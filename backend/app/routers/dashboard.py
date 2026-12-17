"""Overzichtscijfers voor het dashboard."""

from datetime import timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session, contains_eager

from app.auth import CurrentUser, get_current_user
from app.config import Settings, get_settings
from app.database import get_db, utcnow
from app.models import Brand, Post, PostFeedback, PostStatus
from app.schemas import DashboardFeedbackOut, DashboardOut
from app.services import posts as post_service

router = APIRouter(tags=["dashboard"])

# Zo lang na het geplande moment hoort een post geplaatst te zijn; daarna is er iets mis met de cronjob
OVERDUE_AFTER = timedelta(minutes=10)
FEEDBACK_DAYS = 14


@router.get("/dashboard", response_model=DashboardOut)
def dashboard(
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    own_posts = select(Post).join(Brand).where(Brand.user_id == user.id).options(*post_service.LIST_LOAD)
    now = utcnow()

    # Alle tellingen in één query; elke losse query kost een rondje naar de database
    counts = db.execute(
        select(
            func.count(Post.id).filter(Post.status == PostStatus.CONCEPT),
            func.count(Post.id).filter(Post.status == PostStatus.APPROVED, Post.scheduled_at.is_(None), Post.published_at.is_(None)),
            func.count(Post.id).filter(Post.status == PostStatus.APPROVED, Post.scheduled_at >= now),
            func.count(Post.id).filter(Post.status == PostStatus.REJECTED),
        )
        .join(Brand)
        .where(Brand.user_id == user.id)
    ).one()

    attention_query = own_posts.where(
        Post.status == PostStatus.APPROVED,
        Post.published_at.is_(None),
        or_(
            Post.publish_error.is_not(None),
            and_(Post.scheduled_at < now - OVERDUE_AFTER, Post.publishing_started_at.is_(None)),
        ),
    )
    feedback = db.scalars(
        select(PostFeedback)
        .join(PostFeedback.post)
        .join(Post.brand)
        .options(contains_eager(PostFeedback.post).contains_eager(Post.brand))
        .where(Brand.user_id == user.id, PostFeedback.created_at >= now - timedelta(days=FEEDBACK_DAYS))
        .order_by(PostFeedback.id.desc())
        .limit(5)
    )

    upcoming_query = own_posts.where(Post.status == PostStatus.APPROVED, Post.scheduled_at >= now, Post.scheduled_at < now + timedelta(days=7))

    return DashboardOut(
        brands=db.scalar(select(func.count(Brand.id)).where(Brand.user_id == user.id)) or 0,
        concept=counts[0],
        approved_unscheduled=counts[1],
        scheduled_upcoming=counts[2],
        rejected=counts[3],
        generations_today=post_service.generations_last_24h(db, user),
        generation_daily_limit=settings.generation_daily_limit,
        upcoming=[post_service.to_out(p) for p in db.scalars(upcoming_query.order_by(Post.scheduled_at).limit(6))],
        recent_concepts=[
            post_service.to_out(p)
            for p in db.scalars(
                own_posts.where(Post.status == PostStatus.CONCEPT).order_by(Post.created_at.desc()).limit(4)
            )
        ],
        attention=[post_service.to_out(p) for p in db.scalars(attention_query.order_by(Post.scheduled_at).limit(10))],
        feedback=[
            DashboardFeedbackOut(
                id=f.id,
                decision=f.decision,
                comment=f.comment,
                created_at=f.created_at,
                post_id=f.post_id,
                brand_name=f.post.brand.name,
                platform=f.post.platform,
                hook=f.post.hook,
            )
            for f in feedback
        ],
    )
