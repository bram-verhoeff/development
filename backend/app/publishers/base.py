"""Gedeelde interface voor het publiceren naar een platform (fase 2).

Een nieuw platform toevoegen = één subklasse van `Publisher` + registreren in `registry.py`.
De scheduler (fase 2) hoeft alleen deze interface te kennen.
"""

from abc import ABC, abstractmethod
from dataclasses import dataclass
import time
from typing import Protocol

import httpx

from app.models import MediaStatus, Platform, Post, PostMedia
from app.services.ai.platforms import full_text
from app.services.checks import post_warnings


class ConnectedAccount(Protocol):
    """Gekoppeld social-media-account (fase 2: tabel `social_accounts` met versleutelde tokens)."""

    platform: str
    external_account_id: str
    access_token: str


@dataclass(frozen=True)
class PublishResult:
    success: bool
    external_id: str | None = None  # id van de post bij het platform
    url: str | None = None
    error: str | None = None  # vertaalbare foutcode
    retryable: bool = False  # tijdelijke fout (rate limit, storing): later opnieuw proberen


class PublishFailed(Exception):
    """Afgebroken stap binnen een publisher (bijv. een media-upload), met dezelfde velden als PublishResult."""

    def __init__(self, error: str, retryable: bool = False):
        super().__init__(error)
        self.result = PublishResult(success=False, error=error, retryable=retryable)


def attached_media(post: Post) -> PostMedia | None:
    """De afbeelding of video die meegaat: de nieuwste die klaar is."""
    return next((m for m in post.media if m.status == MediaStatus.READY and m.url), None)


def download_media(http: httpx.Client, media: PostMedia) -> bytes:
    """Haalt het bestand uit onze eigen opslag."""
    response = http.get(media.url)
    if response.status_code != 200:
        raise PublishFailed("media_unavailable", retryable=True)
    return response.content


def wait_until(check, timeout: float = 90, interval: float = 3) -> None:
    """Wacht tot een platform klaar is met het verwerken van media. `check` geeft True als het klaar is."""
    deadline = time.monotonic() + timeout
    while not check():
        if time.monotonic() > deadline:
            raise PublishFailed("media_processing", retryable=True)
        time.sleep(interval)


class Publisher(ABC):
    platform: Platform

    def validate(self, post: Post) -> list[str]:
        """Blokkerende problemen vóór publiceren, als codes. Standaard: te lang of te veel hashtags."""
        blocking = {"too_long", "too_many_hashtags"}
        return [
            w["code"]
            for w in post_warnings(post.platform, post.hook, post.body, post.hashtags, post.brand)
            if w["code"] in blocking
        ]

    def render(self, post: Post) -> str:
        """De tekst zoals hij geplaatst wordt; een platform kan dit overschrijven."""
        return full_text(post.hook, post.body, post.hashtags)

    @abstractmethod
    def publish(self, post: Post, account: ConnectedAccount) -> PublishResult:
        """Plaatst de post. Gooit geen uitzonderingen voor platformfouten, maar geeft PublishResult terug."""
