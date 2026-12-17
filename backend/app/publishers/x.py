"""Publiceert een post op X via de v2 API (POST /2/tweets)."""

import logging

import httpx

from app.models import MediaKind, Platform, Post, PostMedia
from app.publishers.base import (
    ConnectedAccount,
    PublishFailed,
    PublishResult,
    Publisher,
    attached_media,
    download_media,
    wait_until,
)
from app.services.social.x import MEDIA_URL, TWEETS_URL

logger = logging.getLogger(__name__)

# X neemt per deel maximaal 5 MB aan
CHUNK_BYTES = 4 * 1024 * 1024


class XPublisher(Publisher):
    platform = Platform.X

    def __init__(self, http: httpx.Client | None = None):
        self.http = http or httpx.Client(timeout=60)

    def publish(self, post: Post, account: ConnectedAccount) -> PublishResult:
        problems = self.validate(post)
        if problems:
            return PublishResult(success=False, error=problems[0])
        headers = {"Authorization": f"Bearer {account.access_token}"}
        body: dict = {"text": self.render(post)}
        try:
            if media := attached_media(post):
                body["media"] = {"media_ids": [self._upload(media, headers)]}
            response = self.http.post(TWEETS_URL, json=body, headers=headers)
        except PublishFailed as e:
            return e.result
        except httpx.HTTPError:
            return PublishResult(success=False, error="platform_unreachable", retryable=True)

        if response.status_code == 201:
            tweet_id = response.json()["data"]["id"]
            return PublishResult(success=True, external_id=tweet_id, url=f"https://x.com/i/web/status/{tweet_id}")

        return self._error(response)

    def _upload(self, media: PostMedia, headers: dict[str, str]) -> str:
        """Uploadt in delen (werkt voor afbeeldingen én video's) en geeft het media-ID terug."""
        data = download_media(self.http, media)
        video = media.kind == MediaKind.VIDEO
        start = {
            "media_type": media.mime_type or ("video/mp4" if video else "image/jpeg"),
            "media_category": "tweet_video" if video else "tweet_image",
            "total_bytes": len(data),
        }
        media_id = self._check(self.http.post(f"{MEDIA_URL}/initialize", json=start, headers=headers)).json()["data"]["id"]
        for index, offset in enumerate(range(0, len(data), CHUNK_BYTES)):
            self._check(
                self.http.post(
                    f"{MEDIA_URL}/{media_id}/append",
                    data={"segment_index": str(index)},
                    files={"media": ("media", data[offset : offset + CHUNK_BYTES], "application/octet-stream")},
                    headers=headers,
                )
            )
        info = self._check(self.http.post(f"{MEDIA_URL}/{media_id}/finalize", headers=headers)).json()["data"].get("processing_info")

        def ready() -> bool:
            response = self._check(self.http.get(MEDIA_URL, params={"command": "STATUS", "media_id": media_id}, headers=headers))
            state = (response.json()["data"].get("processing_info") or {"state": "succeeded"})["state"]
            if state == "failed":
                raise PublishFailed("media_rejected")
            return state == "succeeded"

        if info and info.get("state") != "succeeded":
            wait_until(ready)
        return media_id

    def _check(self, response: httpx.Response) -> httpx.Response:
        if response.status_code == 403:
            # Gekoppeld vóórdat PostPilot om het recht media.write vroeg
            logger.warning("X weigerde de media-upload: %.400s", response.text)
            raise PublishFailed("reconnect_for_media")
        if response.status_code >= 400:
            result = self._error(response)
            raise PublishFailed("media_rejected" if result.error == "publish_rejected" else result.error, result.retryable)
        return response

    def _error(self, response: httpx.Response) -> PublishResult:
        logger.warning("X weigerde de post (%s): %.400s", response.status_code, response.text)
        if response.status_code == 401:
            return PublishResult(success=False, error="connection_expired")
        if response.status_code == 402:
            # X rekent per gebruik; zonder tegoed kan er niet gepost worden
            return PublishResult(success=False, error="platform_payment_required")
        if response.status_code == 403:
            return PublishResult(success=False, error="publish_forbidden")
        if response.status_code == 429:
            return PublishResult(success=False, error="platform_rate_limited", retryable=True)
        if response.status_code >= 500:
            return PublishResult(success=False, error="platform_unavailable", retryable=True)
        return PublishResult(success=False, error="publish_rejected")
