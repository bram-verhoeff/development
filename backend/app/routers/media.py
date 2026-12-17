"""Afbeeldingen en video's genereren bij een post, en de status van een video opvragen."""

import logging
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Response, UploadFile, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.auth import CurrentUser, get_current_user
from app.config import Settings, get_settings
from app.database import get_db, utcnow
from app.models import Brand, GenerationRun, MediaKind, MediaStatus, Platform, Post, PostMedia
from app.schemas import GenerateMediaIn, PostMediaOut
from app.services import media as media_service
from app.services import posts as post_service
from app.services.ai.media import MediaGenerator, aspect_ratio, get_media_generator, media_prompt
from app.services.storage import LogoStorage, StorageError, detect_image_type, get_media_storage

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/posts/{post_id}/media", tags=["media"])


def _owned_media(post: Post, media_id: int) -> PostMedia:
    media = next((m for m in post.media if m.id == media_id), None)
    if media is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "media_not_found")
    return media


def _videos_last_24h(db: Session, user: CurrentUser) -> int:
    since = utcnow() - timedelta(hours=24)
    return db.scalar(
        select(func.count(PostMedia.id))
        .join(Post)
        .join(Brand)
        .where(Brand.user_id == user.id, PostMedia.kind == MediaKind.VIDEO, PostMedia.created_at >= since)
    ) or 0


def _store(storage: LogoStorage, user: CurrentUser, post: Post, data: bytes, mime_type: str) -> str:
    try:
        return media_service.store(storage, user.id, post.id, data, mime_type)
    except StorageError:
        logger.exception("Media-upload mislukt")
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "storage_failed")


@router.post("", response_model=PostMediaOut, status_code=status.HTTP_201_CREATED)
def generate_media(
    post_id: int,
    data: GenerateMediaIn,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
    generator: MediaGenerator = Depends(get_media_generator),
    storage: LogoStorage = Depends(get_media_storage),
):
    """Afbeelding: direct klaar. Video: start op de achtergrond (status "pending"), vraag hem op met GET."""
    post = post_service.get_owned_post(post_id, db, user)
    post_service.ensure_within_limit(db, user, settings)
    kind = MediaKind(data.kind)
    if kind == MediaKind.VIDEO and _videos_last_24h(db, user) >= settings.video_daily_limit:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "video_limit_reached")

    ratio = aspect_ratio(kind, Platform(post.platform))
    prompt = media_prompt(kind, post.brand, post, data.instructions or None, settings)
    media = PostMedia(
        post=post,
        kind=kind,
        aspect_ratio=ratio,
        prompt=prompt,
        instructions=data.instructions or None,
        model=generator.image_model if kind == MediaKind.IMAGE else generator.video_model,
    )

    if kind == MediaKind.IMAGE:
        generated = generator.generate_image(prompt, ratio)
        image = media_service.to_jpeg(generated.data)
        data_out, mime_type = (image.data, "image/jpeg") if image else (generated.data, generated.mime_type)
        media.url = _store(storage, user, post, data_out, mime_type)
        media.mime_type = mime_type
        media.status = MediaStatus.READY
    else:
        media.operation_name = generator.start_video(prompt, ratio)
        media.status = MediaStatus.PENDING

    # Telt mee voor de daglimiet van AI-opdrachten
    db.add(GenerationRun(brand_id=post.brand_id, instructions=f"[{kind.value}] {data.instructions}".strip(), platforms=[post.platform], model=media.model))
    db.add(media)
    db.commit()
    return media


@router.post("/upload", response_model=PostMediaOut, status_code=status.HTTP_201_CREATED)
def upload_media(
    post_id: int,
    file: UploadFile,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
    storage: LogoStorage = Depends(get_media_storage),
):
    """Eigen foto bij de post. Wordt omgezet naar JPEG, zonder gegevens als de locatie waar hij gemaakt is."""
    post = post_service.get_owned_post(post_id, db, user)
    data = file.file.read(media_service.MAX_UPLOAD_BYTES + 1)
    if len(data) > media_service.MAX_UPLOAD_BYTES:
        raise HTTPException(413, "image_too_large")
    image = media_service.to_jpeg(data) if detect_image_type(data) else None
    if image is None:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "image_invalid_type")
    media = PostMedia(
        post=post,
        kind=MediaKind.IMAGE,
        status=MediaStatus.READY,
        url=_store(storage, user, post, image.data, "image/jpeg"),
        mime_type="image/jpeg",
        aspect_ratio=f"{image.width}:{image.height}",
    )
    db.add(media)
    db.commit()
    return media


@router.get("/{media_id}", response_model=PostMediaOut)
def get_media(
    post_id: int,
    media_id: int,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
    generator: MediaGenerator = Depends(get_media_generator),
    storage: LogoStorage = Depends(get_media_storage),
):
    """Voor een video die nog gemaakt wordt: vraagt één keer de status op en rondt hem af als hij klaar is."""
    post = post_service.get_owned_post(post_id, db, user)
    media = _owned_media(post, media_id)
    if media.status != MediaStatus.PENDING or not media.operation_name:
        return media

    try:
        media_service.refresh_video(media, generator, storage, user.id)
    except StorageError:
        logger.exception("Media-upload mislukt")
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "storage_failed")
    db.commit()
    return media


@router.delete("/{media_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_media(
    post_id: int,
    media_id: int,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
    storage: LogoStorage = Depends(get_media_storage),
):
    post = post_service.get_owned_post(post_id, db, user)
    media = _owned_media(post, media_id)
    url = media.url
    db.delete(media)
    db.commit()
    if url:
        try:
            storage.delete(url)
        except StorageError:
            logger.warning("Mediabestand kon niet verwijderd worden: %s", url)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
