"""Beeld en video meesturen bij het plaatsen, met nagebootste API's per platform."""

import io
import json
import uuid
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import httpx
import pytest
from PIL import Image
from sqlalchemy.orm import Session

from app.models import Brand, MediaKind, MediaStatus, Post, PostMedia
from app.publishers import base
from app.publishers.base import PublishResult
from app.publishers.facebook import FacebookPublisher
from app.publishers.instagram import InstagramPublisher
from app.publishers.linkedin import LinkedInPublisher
from app.publishers.x import CHUNK_BYTES, XPublisher
from app.services import publishing, scheduler
from app.services.ai.media import GeneratedFile, VideoStatus
from app.services.media import MAX_SIDE, to_jpeg
from tests.conftest import FakeStorage
from tests.test_connections import brand, connect, linkedin_post, owner, provider, use_publisher  # noqa: F401
from tests.test_media import FakeMedia, media_gen, post  # noqa: F401

FILE_URL = "https://opslag.test/media/1.jpg"


@pytest.fixture(autouse=True)
def no_waiting(monkeypatch):
    monkeypatch.setattr(base.time, "sleep", lambda _s: None)


def make_post(platform: str, kind=MediaKind.IMAGE, mime="image/jpeg", status=MediaStatus.READY) -> Post:
    brand = Brand(user_id=uuid.uuid4(), name="Merk", avoid_terms=[])
    media = PostMedia(id=5, kind=kind, status=status, url=FILE_URL, mime_type=mime, aspect_ratio="1:1")
    return Post(id=1, brand=brand, platform=platform, hook="Hook", body="Tekst", hashtags=[], media=[media])


def account(platform: str) -> SimpleNamespace:
    return SimpleNamespace(platform=platform, external_account_id="123", access_token="token")


class Api:
    """Beantwoordt verzoeken op volgorde van "METHODE pad" en onthoudt ze."""

    def __init__(self, file: bytes, routes: dict):
        self.file, self.routes, self.requests = file, routes, []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if str(request.url) == FILE_URL:
            assert "authorization" not in request.headers  # ons token gaat niet mee naar de opslag
            return httpx.Response(200, content=self.file)
        self.requests.append(request)
        answer = self.routes[f"{request.method} {request.url.path}"]
        return answer(request) if callable(answer) else httpx.Response(200, json=answer)

    @property
    def http(self) -> httpx.Client:
        return httpx.Client(transport=httpx.MockTransport(self))


# ---------- LinkedIn ----------


def test_linkedin_image(settings):
    api = Api(
        b"beeld",
        {
            "POST /rest/images": {"value": {"uploadUrl": "https://up.test/img", "image": "urn:li:image:1"}},
            "PUT /img": lambda r: httpx.Response(201),
            "POST /rest/posts": lambda r: httpx.Response(201, headers={"x-restli-id": "urn:li:share:9"}),
        },
    )
    assert LinkedInPublisher(settings, api.http).publish(make_post("linkedin"), account("linkedin")).success
    init, upload, created = api.requests
    assert init.url.params["action"] == "initializeUpload"
    assert json.loads(init.content) == {"initializeUploadRequest": {"owner": "urn:li:person:123"}}
    assert upload.content == b"beeld"
    assert json.loads(created.content)["content"] == {"media": {"id": "urn:li:image:1"}}


def test_linkedin_video_is_uploaded_in_parts_and_awaited(settings):
    states = iter(["PROCESSING", "AVAILABLE"])

    def videos(request):
        if request.url.params["action"] == "finalizeUpload":
            return httpx.Response(200)
        parts = [{"uploadUrl": "https://up.test/a", "firstByte": 0, "lastByte": 3}, {"uploadUrl": "https://up.test/b", "firstByte": 4, "lastByte": 5}]
        return httpx.Response(200, json={"value": {"video": "urn:li:video:1", "uploadToken": "tok", "uploadInstructions": parts}})

    api = Api(
        b"abcdef",
        {
            "POST /rest/videos": videos,
            "PUT /a": lambda r: httpx.Response(200, headers={"etag": "e1"}),
            "PUT /b": lambda r: httpx.Response(200, headers={"etag": "e2"}),
            "GET /rest/videos/urn:li:video:1": lambda r: httpx.Response(200, json={"status": next(states)}),
            "POST /rest/posts": lambda r: httpx.Response(201),
        },
    )
    post = make_post("linkedin", MediaKind.VIDEO, "video/mp4")
    assert LinkedInPublisher(settings, api.http).publish(post, account("linkedin")).success
    assert [r.content for r in api.requests if r.method == "PUT"] == [b"abcd", b"ef"]
    finalize = next(json.loads(r.content) for r in api.requests if r.url.params.get("action") == "finalizeUpload")
    assert finalize["finalizeUploadRequest"]["uploadedPartIds"] == ["e1", "e2"]


def test_linkedin_does_not_post_without_the_image(settings):
    api = Api(b"x", {"POST /rest/images": lambda r: httpx.Response(500)})
    result = LinkedInPublisher(settings, api.http).publish(make_post("linkedin"), account("linkedin"))
    assert (result.success, result.error, result.retryable) == (False, "platform_unavailable", True)
    assert len(api.requests) == 1


# ---------- X ----------


def test_x_image_is_sent_in_chunks():
    api = Api(
        b"a" * (CHUNK_BYTES + 1),
        {
            "POST /2/media/upload/initialize": {"data": {"id": "77"}},
            "POST /2/media/upload/77/append": {"data": {}},
            "POST /2/media/upload/77/finalize": {"data": {"id": "77"}},
            "POST /2/tweets": lambda r: httpx.Response(201, json={"data": {"id": "1"}}),
        },
    )
    assert XPublisher(api.http).publish(make_post("x"), account("x")).success
    assert json.loads(api.requests[0].content) == {"media_type": "image/jpeg", "media_category": "tweet_image", "total_bytes": CHUNK_BYTES + 1}
    assert sum(r.url.path.endswith("/append") for r in api.requests) == 2
    assert json.loads(api.requests[-1].content)["media"] == {"media_ids": ["77"]}


def test_x_waits_for_video_and_reports_failure():
    api = Api(
        b"film",
        {
            "POST /2/media/upload/initialize": {"data": {"id": "77"}},
            "POST /2/media/upload/77/append": {"data": {}},
            "POST /2/media/upload/77/finalize": {"data": {"processing_info": {"state": "pending"}}},
            "GET /2/media/upload": {"data": {"processing_info": {"state": "failed"}}},
        },
    )
    assert XPublisher(api.http).publish(make_post("x", MediaKind.VIDEO, "video/mp4"), account("x")).error == "media_rejected"


def test_x_old_connection_without_media_scope():
    api = Api(b"x", {"POST /2/media/upload/initialize": lambda r: httpx.Response(403)})
    result = XPublisher(api.http).publish(make_post("x"), account("x"))
    assert result.error == "reconnect_for_media" and not result.retryable


# ---------- Facebook ----------


@pytest.mark.parametrize(
    "kind, edge, field, answer, post_id",
    [
        (MediaKind.IMAGE, "photos", "url", {"id": "foto", "post_id": "123_9"}, "123_9"),
        (MediaKind.VIDEO, "videos", "file_url", {"id": "456"}, "456"),
    ],
)
def test_facebook_media(settings, kind, edge, field, answer, post_id):
    api = Api(b"", {f"POST /{settings.meta_graph_version}/123/{edge}": answer})
    result = FacebookPublisher(settings, api.http).publish(make_post("facebook", kind), account("facebook"))
    assert result.external_id == post_id
    assert httpx.QueryParams(api.requests[0].content.decode())[field] == FILE_URL


# ---------- Instagram ----------


def instagram_routes(settings, **overrides) -> dict:
    v = settings.meta_graph_version
    return {
        f"POST /{v}/123/media": {"id": "c1"},
        f"GET /{v}/c1": {"status_code": "FINISHED"},
        f"POST /{v}/123/media_publish": {"id": "m1"},
        f"GET /{v}/m1": {"permalink": "https://www.instagram.com/p/abc/"},
    } | {k.replace("V", v): value for k, value in overrides.items()}


def test_instagram_photo_and_reel(settings):
    api = Api(b"", instagram_routes(settings))
    publisher = InstagramPublisher(settings, api.http)
    result = publisher.publish(make_post("instagram"), account("instagram"))
    assert result.success and result.external_id == "m1" and result.url == "https://www.instagram.com/p/abc/"
    sent = httpx.QueryParams(api.requests[0].content.decode())
    assert sent["image_url"] == FILE_URL and sent["caption"] == "Hook\n\nTekst"

    api.requests.clear()
    assert publisher.publish(make_post("instagram", MediaKind.VIDEO, "video/mp4"), account("instagram")).success
    assert httpx.QueryParams(api.requests[0].content.decode())["media_type"] == "REELS"


def test_instagram_problems(settings):
    publisher = InstagramPublisher(settings, Api(b"", {}).http)
    no_media = make_post("instagram", status=MediaStatus.FAILED)
    assert publisher.publish(no_media, account("instagram")).error == "media_required"
    assert publisher.publish(make_post("instagram", mime="image/png"), account("instagram")).error == "media_format"

    refused = lambda r: httpx.Response(400, json={"error": {"code": 36003, "error_subcode": 2207009}})  # noqa: E731
    api = Api(b"", instagram_routes(settings, **{"POST /V/123/media": refused}))
    assert InstagramPublisher(settings, api.http).publish(make_post("instagram"), account("instagram")).error == "media_aspect_ratio"


def test_instagram_stays_published_when_the_link_is_unavailable(settings):
    api = Api(b"", instagram_routes(settings, **{"GET /V/m1": lambda r: httpx.Response(500)}))
    result = InstagramPublisher(settings, api.http).publish(make_post("instagram"), account("instagram"))
    assert result.success and result.url is None  # anders zou de scheduler hem nog eens plaatsen


# ---------- Wachten op een video die nog gemaakt wordt ----------


def test_scheduled_post_waits_for_its_video(client, owner, brand, linkedin_post, provider, engine, settings, monkeypatch):
    connect(client, owner, brand["id"])
    url = f"/posts/{linkedin_post['id']}"
    client.post(f"{url}/status", json={"status": "approved"}, headers=owner)
    at = datetime.now(UTC) + timedelta(minutes=1)
    client.put(f"{url}/schedule", json={"scheduled_at": at.isoformat()}, headers=owner)

    fake = FakeMedia()
    monkeypatch.setattr(publishing, "get_media_generator", lambda _s: fake)
    monkeypatch.setattr(publishing, "media_storage", lambda _s: FakeStorage())
    published = use_publisher(monkeypatch, PublishResult(success=True, external_id="1"))
    with Session(engine, expire_on_commit=False) as db:
        db.add(PostMedia(post_id=linkedin_post["id"], kind="video", status="pending", operation_name="operations/abc123"))
        db.commit()
        assert scheduler.run_due(db, settings, at).retrying == [linkedin_post["id"]]
        assert published.calls == []
        fake.video_status = VideoStatus(done=True, file=GeneratedFile(b"mp4", "video/mp4"))
        assert scheduler.run_due(db, settings, at + timedelta(minutes=3)).published == [linkedin_post["id"]]
        assert db.get(Post, linkedin_post["id"]).media[0].status == "ready"


# ---------- Eigen foto ----------


def photo(size=(3000, 1500), fmt="PNG", mode="RGBA", **save) -> bytes:
    out = io.BytesIO()
    Image.new(mode, size).save(out, fmt, **save)
    return out.getvalue()


def test_upload_own_photo(client, owner, post, media_gen):
    url = f"/posts/{post['id']}/media/upload"
    response = client.post(url, files={"file": ("foto.png", photo(), "image/png")}, headers=owner)
    assert response.status_code == 201, response.text
    media = response.json()
    assert media["mime_type"] == "image/jpeg" and media["aspect_ratio"] == f"{MAX_SIDE}:{MAX_SIDE // 2}"
    assert media["url"].endswith(".jpg")
    # Kost geen AI-opdracht (alleen het genereren van de post zelf telt)
    assert client.get("/dashboard", headers=owner).json()["generations_today"] == 1


def test_upload_refuses_other_files_and_other_users(client, owner, post, media_gen, auth_headers):
    url = f"/posts/{post['id']}/media/upload"
    for data in (b"<svg></svg>", b"\x89PNG\r\n\x1a\nkapot"):
        assert client.post(url, files={"file": ("x.png", data, "image/png")}, headers=owner).json()["detail"] == "image_invalid_type"
    other = auth_headers(email="tweede@voorbeeld.nl")
    assert client.post(url, files={"file": ("x.png", photo(), "image/png")}, headers=other).status_code == 404


def test_to_jpeg_strips_metadata_and_whitens_transparency():
    exif = Image.Exif()
    exif[0x010E] = "geheime locatie"
    image = Image.open(io.BytesIO(to_jpeg(photo((10, 10), "JPEG", "RGB", exif=exif)).data))
    assert image.format == "JPEG" and not image.getexif()
    transparent = Image.open(io.BytesIO(to_jpeg(photo((10, 10))).data))
    assert transparent.getpixel((5, 5)) == (255, 255, 255)
