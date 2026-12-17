"""Eén post plaatsen op het gekoppelde account. Gedeeld door "Nu plaatsen" en de scheduler."""

import logging
from datetime import datetime, timedelta

from sqlalchemy import ColumnElement, or_, update
from sqlalchemy.orm import Session

from app.config import Settings
from app.database import utcnow
from app.models import MediaStatus, Platform, Post
from app.publishers import registry as publisher_registry
from app.publishers.base import PublishResult
from app.services import connections as connection_service
from app.services import media as media_service
from app.services.ai.media import get_media_generator
from app.services.ai.writer import AIError
from app.services.crypto import CryptoError
from app.services.social.base import SocialError
from app.services.storage import StorageError, media_storage

logger = logging.getLogger(__name__)

# Een vergrendeling die zo lang bestaat, hoort bij een vastgelopen poging en mag worden overgenomen
LOCK_TIMEOUT = timedelta(minutes=10)


def claim(db: Session, post_id: int, now: datetime, *conditions: ColumnElement[bool]) -> bool:
    """Vergrendelt de post in één atomaire update, zodat hij nooit dubbel geplaatst wordt.

    Lukt alleen als de post nog niet online staat, niemand anders er al mee bezig is
    en aan de extra voorwaarden voldoet. Geeft True als deze aanroep de post heeft.
    """
    result = db.execute(
        update(Post)
        .where(
            Post.id == post_id,
            Post.published_at.is_(None),
            or_(Post.publishing_started_at.is_(None), Post.publishing_started_at < now - LOCK_TIMEOUT),
            *conditions,
        )
        .values(publishing_started_at=now)
        .execution_options(synchronize_session=False)
    )
    db.commit()
    return result.rowcount == 1


def release(db: Session, post: Post) -> None:
    post.publishing_started_at = None
    db.commit()


def attempt_publish(db: Session, post: Post, settings: Settings) -> PublishResult:
    """Plaatst een (vergrendelde) post en werkt de publicatievelden bij.

    Gooit geen uitzonderingen voor platform- of koppelingsfouten: die komen als foutcode terug.
    """
    result = _publish(db, post, settings)
    if result.success:
        post.published_at = utcnow()
        post.external_post_id = result.external_id
        post.external_url = result.url
        post.publish_error = None
        post.publish_attempts = 0
        post.next_attempt_at = None
        post.scheduled_at = None  # staat nu online; niet meer "gepland"
    else:
        post.publish_error = result.error or "publish_failed"
    db.commit()
    return result


def _media_problem(post: Post, settings: Settings) -> PublishResult | None:
    """Wordt er nog een video gemaakt, dan wacht de post daarop; anders zou hij zonder video online komen."""
    newest = post.media[0] if post.media else None
    if newest is None or newest.status != MediaStatus.PENDING:
        return None
    try:
        media_service.refresh_video(newest, get_media_generator(settings), media_storage(settings), post.brand.user_id)
    except (AIError, StorageError):
        logger.exception("Video van post %s kon niet afgerond worden", post.id)
    if newest.status == MediaStatus.PENDING:
        return PublishResult(success=False, error="media_pending", retryable=True)
    if newest.status == MediaStatus.FAILED:
        return PublishResult(success=False, error="media_failed")
    return None


def _publish(db: Session, post: Post, settings: Settings) -> PublishResult:
    # Je eigen profiel, of bij een LinkedIn-bedrijfspagina de pagina-koppeling
    account = connection_service.account_for(db, post)
    if account is None:
        return PublishResult(success=False, error="not_connected")
    if connection_service.is_expired(account):
        return PublishResult(success=False, error="connection_expired")
    try:
        publisher = publisher_registry.get_publisher(post.platform)
    except publisher_registry.PublisherNotAvailable:
        return PublishResult(success=False, error="platform_not_supported")

    if problem := _media_problem(post, settings):
        return problem

    try:
        # Ververst het token eerst als dat nodig is (X: elke 2 uur, TikTok: elke dag)
        page_id = post.publish_as if post.platform == Platform.LINKEDIN else None
        credentials = connection_service.fresh_credentials(db, account, settings, page_id)
        return publisher.publish(post, credentials)
    except SocialError as exc:
        return PublishResult(success=False, error=exc.code, retryable=exc.status >= 500)
    except CryptoError:
        return PublishResult(success=False, error="secret_not_configured")
    except Exception:
        # Onverwachte fout (netwerk, bug in een publisher): later opnieuw proberen
        logger.exception("Publiceren van post %s mislukt", post.id)
        return PublishResult(success=False, error="publish_failed", retryable=True)
