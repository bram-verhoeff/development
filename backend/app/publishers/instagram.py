"""Publiceert een foto of Reel op Instagram (Content Publishing API met Instagram Login).

In drie stappen: een container aanmaken, wachten tot Instagram het bestand verwerkt heeft, en publiceren.
Instagram haalt het bestand zelf op bij onze opslag en accepteert voor foto's alleen JPEG.
"""

import logging

import httpx

from app.config import Settings
from app.models import MediaKind, Platform, Post
from app.publishers.base import ConnectedAccount, PublishFailed, PublishResult, Publisher, attached_media, wait_until

logger = logging.getLogger(__name__)

# Subcodes van Instagram voor een beeldverhouding die niet mag
ASPECT_RATIO_SUBCODES = {2207009}


class InstagramPublisher(Publisher):
    platform = Platform.INSTAGRAM

    def __init__(self, settings: Settings, http: httpx.Client | None = None):
        self.base = f"https://graph.instagram.com/{settings.meta_graph_version}"
        self.http = http or httpx.Client(timeout=60)

    def publish(self, post: Post, account: ConnectedAccount) -> PublishResult:
        problems = self.validate(post)
        if problems:
            return PublishResult(success=False, error=problems[0])
        media = attached_media(post)
        if media is None:
            return PublishResult(success=False, error="media_required")
        if media.kind == MediaKind.IMAGE and media.mime_type != "image/jpeg":
            # Beeld van vóór de omzetting naar JPEG
            return PublishResult(success=False, error="media_format")

        fields = {"caption": self.render(post)}
        if media.kind == MediaKind.VIDEO:
            fields |= {"media_type": "REELS", "video_url": media.url}
        else:
            fields["image_url"] = media.url

        token = account.access_token
        try:
            container = self._call("POST", f"{account.external_account_id}/media", token, fields)["id"]

            def ready() -> bool:
                state = self._call("GET", container, token, {"fields": "status_code"}).get("status_code")
                if state in ("ERROR", "EXPIRED"):
                    raise PublishFailed("media_rejected")
                return state == "FINISHED"

            wait_until(ready)
            media_id = self._call("POST", f"{account.external_account_id}/media_publish", token, {"creation_id": container})["id"]
        except PublishFailed as e:
            return e.result
        except httpx.HTTPError:
            return PublishResult(success=False, error="platform_unreachable", retryable=True)

        # De post staat online; lukt het ophalen van de link niet, dan is dat geen mislukte plaatsing
        try:
            url = self._call("GET", media_id, token, {"fields": "permalink"}).get("permalink")
        except (PublishFailed, httpx.HTTPError):
            url = None
        return PublishResult(success=True, external_id=media_id, url=url)

    def _call(self, method: str, path: str, token: str, fields: dict[str, str]) -> dict:
        fields = fields | {"access_token": token}
        payload = {"params": fields} if method == "GET" else {"data": fields}
        response = self.http.request(method, f"{self.base}/{path}", **payload)
        if response.status_code == 200:
            return response.json()

        logger.warning("Instagram weigerde het verzoek (%s): %.400s", response.status_code, response.text)
        is_json = "json" in response.headers.get("content-type", "")
        error = (response.json().get("error") or {}) if is_json else {}
        code = error.get("code")
        if code == 190 or response.status_code == 401:
            raise PublishFailed("connection_expired")
        if error.get("error_subcode") in ASPECT_RATIO_SUBCODES:
            raise PublishFailed("media_aspect_ratio")
        if code == 10 or (isinstance(code, int) and 200 <= code < 300) or response.status_code == 403:
            raise PublishFailed("publish_forbidden")
        if response.status_code == 429 or code in (4, 9, 17, 32, 613):
            raise PublishFailed("platform_rate_limited", retryable=True)
        if response.status_code >= 500:
            raise PublishFailed("platform_unavailable", retryable=True)
        raise PublishFailed("publish_rejected")
