"""Klantgoedkeuring: een klant beoordeelt posts via een link, zonder account."""

import hashlib
import json
import secrets
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.auth import CurrentUser, get_current_user
from app.database import get_db, utcnow
from app.models import ApprovalLink, FeedbackDecision, Post, PostFeedback, PostStatus
from app.publishers.base import attached_media
from app.routers.brands import get_owned_brand
from app.schemas import (
    ApprovalLinkCreatedOut,
    ApprovalLinkIn,
    ApprovalLinkOut,
    ReviewDecisionIn,
    ReviewOut,
    ReviewPostOut,
)
from app.services import posts as post_service

router = APIRouter(tags=["approvals"])

LINK_VALID = timedelta(days=30)
# Genoeg voor een echte klant; begrenst wat iemand met een gelekte link kan opslaan
MAX_FEEDBACK_PER_LINK = 500


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def revision(post: Post) -> str:
    """Vingerafdruk van wat de klant ziet: tekst en beeld."""
    media = attached_media(post)
    content = json.dumps([post.hook, post.body, post.hashtags, media.id if media else None])
    return hashlib.sha256(content.encode()).hexdigest()[:32]


def _link_posts(db: Session, link: ApprovalLink) -> list[Post]:
    """De posts achter de link. Wat de gebruiker zelf heeft afgewezen, hoeft de klant niet meer te zien."""
    query = (
        select(Post)
        .where(Post.id.in_(link.post_ids), Post.brand_id == link.brand_id, Post.status != PostStatus.REJECTED)
        .options(*post_service.LIST_LOAD, selectinload(Post.feedback), selectinload(Post.versions))
    )
    return sorted(db.scalars(query), key=lambda p: (p.scheduled_at is None, p.scheduled_at or p.created_at, p.id))


def _state(post: Post) -> str:
    if post.status == PostStatus.APPROVED:
        return "approved"
    latest = post.feedback[0] if post.feedback else None
    if latest is None or latest.decision != FeedbackDecision.CHANGES:
        return "open"
    # Na de reactie aangepast: de klant mag opnieuw kijken
    revised = post.versions and post.versions[-1].created_at > latest.created_at
    return "open" if revised else "changes"


def _link_out(db: Session, link: ApprovalLink) -> dict:
    states = [_state(p) for p in _link_posts(db, link)]
    return {
        "id": link.id,
        "created_at": link.created_at,
        "expires_at": link.expires_at,
        "total": len(states),
        "approved": states.count("approved"),
        "changes": states.count("changes"),
    }


# ---------- Voor de gebruiker ----------


@router.get("/brands/{brand_id}/approval-links", response_model=list[ApprovalLinkOut])
def list_links(brand_id: int, db: Session = Depends(get_db), user: CurrentUser = Depends(get_current_user)):
    brand = get_owned_brand(brand_id, db, user)
    links = db.scalars(
        select(ApprovalLink)
        .where(ApprovalLink.brand_id == brand.id, ApprovalLink.expires_at > utcnow())
        .order_by(ApprovalLink.id.desc())
    ).all()
    return [_link_out(db, link) for link in links]


@router.post(
    "/brands/{brand_id}/approval-links", response_model=ApprovalLinkCreatedOut, status_code=status.HTTP_201_CREATED
)
def create_link(
    brand_id: int, data: ApprovalLinkIn, db: Session = Depends(get_db), user: CurrentUser = Depends(get_current_user)
):
    brand = get_owned_brand(brand_id, db, user)
    post_ids = list(dict.fromkeys(data.post_ids))
    found = db.scalars(
        select(Post.id).where(Post.id.in_(post_ids), Post.brand_id == brand.id, Post.status == PostStatus.CONCEPT)
    ).all()
    if len(found) != len(post_ids):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "post_not_found")

    token = secrets.token_urlsafe(32)
    link = ApprovalLink(
        brand_id=brand.id, token_hash=_hash(token), post_ids=post_ids, expires_at=utcnow() + LINK_VALID
    )
    db.add(link)
    db.commit()
    return _link_out(db, link) | {"token": token}


@router.delete("/brands/{brand_id}/approval-links/{link_id}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_link(
    brand_id: int, link_id: int, db: Session = Depends(get_db), user: CurrentUser = Depends(get_current_user)
):
    brand = get_owned_brand(brand_id, db, user)
    link = db.get(ApprovalLink, link_id)
    if link is None or link.brand_id != brand.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "link_not_found")
    db.delete(link)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------- Voor de klant (zonder login; het token is de toegang) ----------


def get_link(token: str, db: Session = Depends(get_db)) -> ApprovalLink:
    link = db.scalar(select(ApprovalLink).where(ApprovalLink.token_hash == _hash(token)))
    if link is None or link.expires_at <= utcnow():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "link_not_found")
    return link


def _review_post(post: Post) -> ReviewPostOut:
    media = attached_media(post)
    state = _state(post)
    return ReviewPostOut(
        id=post.id,
        platform=post.platform,
        hook=post.hook,
        body=post.body,
        hashtags=post.hashtags,
        scheduled_at=post.scheduled_at,
        media_url=media.url if media else None,
        media_kind=media.kind if media else None,
        media_ratio=media.aspect_ratio if media else None,
        revision=revision(post),
        state=state,
        comment=post.feedback[0].comment if state == "changes" else "",
    )


@router.get("/review/{token}", response_model=ReviewOut)
def review(link: ApprovalLink = Depends(get_link), db: Session = Depends(get_db)):
    return ReviewOut(
        brand_name=link.brand.name,
        logo_url=link.brand.logo_url,
        expires_at=link.expires_at,
        posts=[_review_post(p) for p in _link_posts(db, link)],
    )


@router.post("/review/{token}/posts/{post_id}", response_model=ReviewPostOut)
def decide(
    post_id: int, data: ReviewDecisionIn, link: ApprovalLink = Depends(get_link), db: Session = Depends(get_db)
):
    post = db.get(Post, post_id) if post_id in link.post_ids else None
    if post is None or post.brand_id != link.brand_id or post.status == PostStatus.REJECTED:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "post_not_found")
    if post.status != PostStatus.CONCEPT:
        raise HTTPException(status.HTTP_409_CONFLICT, "already_reviewed")
    if data.revision != revision(post):
        raise HTTPException(status.HTTP_409_CONFLICT, "post_changed")
    given = db.scalar(select(func.count(PostFeedback.id)).where(PostFeedback.approval_link_id == link.id)) or 0
    if given >= MAX_FEEDBACK_PER_LINK:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "too_much_feedback")

    post.feedback.insert(0, PostFeedback(approval_link_id=link.id, decision=data.decision, comment=data.comment))
    if data.decision == FeedbackDecision.APPROVED:
        post_service.change_status(post, PostStatus.APPROVED)
    db.commit()
    return _review_post(post)
