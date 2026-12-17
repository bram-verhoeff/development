"""Posts bekijken, bewerken, goedkeuren/afwijzen, herschrijven en inplannen."""

from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.auth import CurrentUser, get_current_user
from app.config import Settings, get_settings
from app.database import get_db, utcnow
from app.models import Brand, GenerationRun, Platform, Post, PostStatus, VersionOrigin
from app.schemas import (
    PostBulkDeleteIn,
    PostBulkStatusIn,
    PostDetailOut,
    PostOut,
    PostScheduleIn,
    PostStatusIn,
    PostUpdateIn,
    PublishAsIn,
    RegenerateIn,
)
from app.services import posts as post_service
from app.services import publishing, scheduler
from app.services.ai.writer import BaseWriter, get_writer
from app.services.social.registry import LINKEDIN_PAGES

router = APIRouter(prefix="/posts", tags=["posts"])

# Een klein beetje speling, zodat "nu" inplannen niet faalt door klokverschil
SCHEDULE_GRACE = timedelta(minutes=5)

# Foutcodes van publiceren die geen platformfout (502) zijn
PUBLISH_ERROR_STATUS = {
    "not_connected": status.HTTP_409_CONFLICT,
    "connection_expired": status.HTTP_409_CONFLICT,
    "platform_not_supported": status.HTTP_501_NOT_IMPLEMENTED,
    "media_pending": status.HTTP_409_CONFLICT,
    "media_processing": status.HTTP_409_CONFLICT,
    "media_required": status.HTTP_409_CONFLICT,
    "manual_only": status.HTTP_501_NOT_IMPLEMENTED,
    "secret_not_configured": status.HTTP_503_SERVICE_UNAVAILABLE,
}


@router.get("", response_model=list[PostOut])
def list_posts(
    brand_id: int | None = None,
    generation_run_id: int | None = None,
    platform: list[Platform] = Query(default=[]),
    status_: list[PostStatus] = Query(default=[], alias="status"),
    scheduled: bool | None = None,
    published: bool | None = None,
    start: datetime | None = Query(default=None, description="Ingepland of geplaatst vanaf (met tijdzone)"),
    end: datetime | None = Query(default=None, description="Ingepland of geplaatst tot (met tijdzone)"),
    limit: int = Query(default=200, ge=1, le=500),
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
):
    query = select(Post).join(Brand).where(Brand.user_id == user.id)
    if brand_id is not None:
        query = query.where(Post.brand_id == brand_id)
    if generation_run_id is not None:
        query = query.where(Post.generation_run_id == generation_run_id)
    if platform:
        query = query.where(Post.platform.in_(platform))
    if status_:
        query = query.where(Post.status.in_(status_))
    if scheduled is not None:
        query = query.where(Post.scheduled_at.is_not(None) if scheduled else Post.scheduled_at.is_(None))
        if not scheduled:
            query = query.where(Post.published_at.is_(None))  # staat al online; niets meer te plannen
    if published is not None:
        query = query.where(Post.published_at.is_not(None) if published else Post.published_at.is_(None))
    # In de kalender staat een geplaatste post op het moment van plaatsen
    moment = func.coalesce(Post.published_at, Post.scheduled_at)
    if start is not None:
        query = query.where(moment >= start)
    if end is not None:
        query = query.where(moment < end)

    # Ingeplande posts op volgorde van moment, de rest nieuwste eerst
    order = moment.asc() if (scheduled or start or end) else Post.created_at.desc()
    query = query.options(*post_service.LIST_LOAD)
    posts = db.scalars(query.order_by(order, Post.id.desc()).limit(limit)).all()
    return [post_service.to_out(p) for p in posts]


@router.get("/{post_id}", response_model=PostDetailOut)
def get_post(post_id: int, db: Session = Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    return post_service.to_detail(post_service.get_owned_post(post_id, db, user))


@router.patch("/{post_id}", response_model=PostDetailOut)
def update_post(
    post_id: int, data: PostUpdateIn, db: Session = Depends(get_db), user: CurrentUser = Depends(get_current_user)
):
    """Tekst zelf aanpassen. De status blijft gelijk: jij hebt het zelf geschreven."""
    post = post_service.get_owned_post(post_id, db, user)
    hashtags = list(dict.fromkeys(data.hashtags))
    post_service.set_content(post, data.hook, data.body, hashtags, VersionOrigin.EDITED)
    db.commit()
    return post_service.to_detail(post)


@router.post("/{post_id}/status", response_model=PostDetailOut)
def set_status(
    post_id: int, data: PostStatusIn, db: Session = Depends(get_db), user: CurrentUser = Depends(get_current_user)
):
    post = post_service.get_owned_post(post_id, db, user)
    post_service.change_status(post, data.status)
    db.commit()
    return post_service.to_detail(post)


@router.put("/{post_id}/schedule", response_model=PostDetailOut)
def schedule_post(
    post_id: int, data: PostScheduleIn, db: Session = Depends(get_db), user: CurrentUser = Depends(get_current_user)
):
    post = post_service.get_owned_post(post_id, db, user)
    if post.published_at is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "already_published")
    if data.scheduled_at is not None:
        # Een voorstel uit een weekplan (concept met datum) mag je verzetten; het wordt pas geplaatst na goedkeuring
        proposal = post.status == PostStatus.CONCEPT and post.scheduled_at is not None
        if post.status != PostStatus.APPROVED and not proposal:
            raise HTTPException(status.HTTP_409_CONFLICT, "post_not_approved")
        if data.scheduled_at < utcnow() - SCHEDULE_GRACE:
            raise HTTPException(422, "schedule_in_past")
    post.scheduled_at = data.scheduled_at.astimezone(UTC) if data.scheduled_at else None
    scheduler.reset_attempts(post)
    db.commit()
    return post_service.to_detail(post)


@router.put("/{post_id}/publish-as", response_model=PostDetailOut)
def set_publish_as(
    post_id: int, data: PublishAsIn, db: Session = Depends(get_db), user: CurrentUser = Depends(get_current_user)
):
    """LinkedIn: plaatsen op je eigen profiel (None) of op een gekoppelde bedrijfspagina."""
    post = post_service.get_owned_post(post_id, db, user)
    if post.platform != Platform.LINKEDIN:
        raise HTTPException(422, "publish_as_linkedin_only")
    if post.published_at is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "already_published")
    if data.publish_as is not None:
        account = next((a for a in post.brand.social_accounts if a.platform == LINKEDIN_PAGES), None)
        if account is None or data.publish_as not in {p.external_id for p in account.pages}:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "page_not_available")
    post.publish_as = data.publish_as
    # Een eerdere fout hoorde bij de vorige keuze; de scheduler begint opnieuw
    scheduler.reset_attempts(post)
    db.commit()
    return post_service.to_detail(post)


@router.post("/{post_id}/regenerate", response_model=PostDetailOut)
def regenerate_post(
    post_id: int,
    data: RegenerateIn,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
    writer: BaseWriter = Depends(get_writer),
):
    """Laat Claude de post herschrijven. Nieuwe tekst = opnieuw beoordelen, dus terug naar concept."""
    post = post_service.get_owned_post(post_id, db, user)
    if post.published_at is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "already_published")
    post_service.ensure_within_limit(db, user, settings)

    result = writer.regenerate(
        post.brand, Platform(post.platform), post.hook, post.body, post.hashtags, data.instructions
    )
    db.add(
        GenerationRun(
            brand_id=post.brand_id,
            instructions=data.instructions or None,
            platforms=[post.platform],
            model=result.usage.model,
            input_tokens=result.usage.input_tokens,
            output_tokens=result.usage.output_tokens,
        )
    )
    draft = result.post
    post_service.set_content(
        post, draft.hook, draft.body, draft.hashtags, VersionOrigin.REGENERATED, data.instructions or None
    )
    if post.status != PostStatus.CONCEPT:  # een weekplan-voorstel houdt zijn plek
        post.status = PostStatus.CONCEPT
        post.scheduled_at = None
    db.commit()
    return post_service.to_detail(post)


@router.post("/{post_id}/versions/{version_id}/restore", response_model=PostDetailOut)
def restore_version(
    post_id: int, version_id: int, db: Session = Depends(get_db), user: CurrentUser = Depends(get_current_user)
):
    post = post_service.get_owned_post(post_id, db, user)
    version = next((v for v in post.versions if v.id == version_id), None)
    if version is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "version_not_found")
    post_service.set_content(post, version.hook, version.body, list(version.hashtags), VersionOrigin.EDITED)
    db.commit()
    return post_service.to_detail(post)


@router.post("/bulk-status", response_model=list[PostOut])
def bulk_set_status(
    data: PostBulkStatusIn, db: Session = Depends(get_db), user: CurrentUser = Depends(get_current_user)
):
    """Meerdere posts in één keer goedkeuren of afwijzen, bijvoorbeeld een heel weekplan."""
    posts = [post_service.get_owned_post(post_id, db, user) for post_id in dict.fromkeys(data.post_ids)]
    for post in posts:
        post_service.change_status(post, data.status)
    db.commit()
    return [post_service.to_out(p) for p in posts]


@router.post("/bulk-delete", status_code=status.HTTP_204_NO_CONTENT)
def bulk_delete_posts(
    data: PostBulkDeleteIn, db: Session = Depends(get_db), user: CurrentUser = Depends(get_current_user)
):
    """Meerdere posts tegelijk verwijderen (bijv. alle afgewezen posts opschonen)."""
    if not data.post_ids:
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    posts = db.scalars(
        select(Post).join(Brand).where(Brand.user_id == user.id, Post.id.in_(data.post_ids))
    ).all()
    for post in posts:
        db.delete(post)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/{post_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_post(post_id: int, db: Session = Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    db.delete(post_service.get_owned_post(post_id, db, user))
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{post_id}/publish", response_model=PostDetailOut)
def publish_post(
    post_id: int,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    """Plaatst een goedgekeurde post nu meteen op het gekoppelde account."""
    post = post_service.get_owned_post(post_id, db, user)
    if post.status != PostStatus.APPROVED:
        raise HTTPException(status.HTTP_409_CONFLICT, "post_not_approved")
    if post.published_at is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "already_published")
    # Vergrendelen, zodat de scheduler deze post niet tegelijk ook plaatst
    if not publishing.claim(db, post.id, utcnow()):
        raise HTTPException(status.HTTP_409_CONFLICT, "publish_in_progress")
    db.refresh(post)
    try:
        result = publishing.attempt_publish(db, post, settings)
        if result.success:
            return post_service.to_detail(post)
        raise HTTPException(PUBLISH_ERROR_STATUS.get(result.error, status.HTTP_502_BAD_GATEWAY), result.error or "publish_failed")
    finally:
        publishing.release(db, post)
