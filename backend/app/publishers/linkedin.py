"""Publiceert een post op LinkedIn (Posts API): op je eigen profiel of op een gekoppelde bedrijfspagina."""

import logging
from urllib.parse import quote

import httpx

from app.config import Settings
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
from app.services.social.linkedin import IMAGES_URL, POSTS_URL, VIDEOS_URL, to_little_text
from app.services.social.registry import LINKEDIN_PAGES

logger = logging.getLogger(__name__)


def author_urn(account: ConnectedAccount) -> str:
    """Via de pagina-koppeling post je als bedrijfspagina, anders als jezelf."""
    kind = "organization" if account.platform == LINKEDIN_PAGES else "person"
    return f"urn:li:{kind}:{account.external_account_id}"


class LinkedInPublisher(Publisher):
    platform = Platform.LINKEDIN

    def __init__(self, settings: Settings, http: httpx.Client | None = None):
        self.api_version = settings.linkedin_api_version
        self.http = http or httpx.Client(timeout=60)

    def render(self, post: Post) -> str:
        return to_little_text(post.hook, post.body, post.hashtags)

    def publish(self, post: Post, account: ConnectedAccount) -> PublishResult:
        problems = self.validate(post)
        if problems:
            return PublishResult(success=False, error=problems[0])

        body = {
            "author": author_urn(account),
            "commentary": self.render(post),
            "visibility": "PUBLIC",
            "distribution": {"feedDistribution": "MAIN_FEED", "targetEntities": [], "thirdPartyDistributionChannels": []},
            "lifecycleState": "PUBLISHED",
            "isReshareDisabledByAuthor": False,
        }
        headers = {
            "Authorization": f"Bearer {account.access_token}",
            "LinkedIn-Version": self.api_version,
            "X-Restli-Protocol-Version": "2.0.0",
        }
        try:
            if media := attached_media(post):
                body["content"] = {"media": {"id": self._upload(media, author_urn(account), headers)}}
            response = self.http.post(POSTS_URL, json=body, headers=headers)
        except PublishFailed as e:
            return e.result
        except httpx.HTTPError:
            return PublishResult(success=False, error="platform_unreachable", retryable=True)

        if response.status_code == 201:
            urn = response.headers.get("x-restli-id", "")
            url = f"https://www.linkedin.com/feed/update/{urn}/" if urn else None
            return PublishResult(success=True, external_id=urn or None, url=url)

        return self._error(response)

    def _upload(self, media: PostMedia, owner: str, headers: dict[str, str]) -> str:
        """Zet de afbeelding of video klaar bij LinkedIn en geeft de URN ervan terug."""
        data = download_media(self.http, media)
        auth = {"Authorization": headers["Authorization"]}

        if media.kind == MediaKind.IMAGE:
            value = self._call("POST", IMAGES_URL, headers, "initializeUpload", {"initializeUploadRequest": {"owner": owner}}).json()["value"]
            self._check(self.http.put(value["uploadUrl"], content=data, headers=auth))
            return value["image"]

        request = {"owner": owner, "fileSizeBytes": len(data), "uploadCaptions": False, "uploadThumbnail": False}
        value = self._call("POST", VIDEOS_URL, headers, "initializeUpload", {"initializeUploadRequest": request}).json()["value"]
        part_ids = []
        for part in value["uploadInstructions"]:
            chunk = data[part["firstByte"] : part["lastByte"] + 1]
            response = self._check(
                self.http.put(part["uploadUrl"], content=chunk, headers=auth | {"Content-Type": "application/octet-stream"})
            )
            part_ids.append(response.headers.get("etag", ""))
        finalize = {"video": value["video"], "uploadToken": value.get("uploadToken", ""), "uploadedPartIds": part_ids}
        self._call("POST", VIDEOS_URL, headers, "finalizeUpload", {"finalizeUploadRequest": finalize})

        def ready() -> bool:
            response = self._check(self.http.get(f"{VIDEOS_URL}/{quote(value['video'], safe='')}", headers=headers))
            state = response.json().get("status")
            if state == "PROCESSING_FAILED":
                raise PublishFailed("media_rejected")
            return state == "AVAILABLE"

        wait_until(ready)
        return value["video"]

    def _call(self, method: str, url: str, headers: dict[str, str], action: str, body: dict) -> httpx.Response:
        return self._check(self.http.request(method, url, params={"action": action}, json=body, headers=headers))

    def _check(self, response: httpx.Response) -> httpx.Response:
        if response.status_code >= 400:
            result = self._error(response)
            raise PublishFailed("media_rejected" if result.error == "publish_rejected" else result.error, result.retryable)
        return response

    def _error(self, response: httpx.Response) -> PublishResult:
        logger.warning("LinkedIn weigerde de post (%s): %.400s", response.status_code, response.text)
        if response.status_code == 401:
            return PublishResult(success=False, error="connection_expired")
        if response.status_code == 403:
            return PublishResult(success=False, error="publish_forbidden")
        if response.status_code == 426:
            # Verouderde LINKEDIN_API_VERSION
            return PublishResult(success=False, error="platform_version_outdated")
        if response.status_code == 429:
            return PublishResult(success=False, error="platform_rate_limited", retryable=True)
        if response.status_code >= 500:
            return PublishResult(success=False, error="platform_unavailable", retryable=True)
        return PublishResult(success=False, error="publish_rejected")
