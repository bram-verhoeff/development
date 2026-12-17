"""Klantgoedkeuring, weekplan, wachtlijst, merkvoorstel, AI-context en het dashboard."""

from datetime import UTC, date, datetime, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import ApprovalLink, Platform, Post, WaitlistSignup
from app.schemas import BrandSuggestion
from app.services.ai import prompts
from app.services.week_plan import week_slots
from tests.test_brands import BRAND


@pytest.fixture
def owner(auth_headers):
    return auth_headers()


@pytest.fixture
def brand(client, owner):
    return client.post("/brands", json=BRAND, headers=owner).json()


@pytest.fixture
def posts(client, owner, brand, writer):
    data = {"brand_id": brand["id"], "platforms": ["linkedin"], "posts_per_platform": 3}
    return client.post("/generate", json=data, headers=owner).json()["posts"]


def change(engine, post_id: int, **values) -> None:
    with Session(engine) as db:
        post = db.get(Post, post_id)
        for key, value in values.items():
            setattr(post, key, value)
        db.commit()


# ---------- Klantgoedkeuring ----------


@pytest.fixture
def link(client, owner, brand, posts):
    body = {"post_ids": [p["id"] for p in posts[:2]]}
    response = client.post(f"/brands/{brand['id']}/approval-links", json=body, headers=owner)
    assert response.status_code == 201, response.text
    return response.json()


def test_client_reviews_without_login(client, owner, brand, posts, link, engine):
    url = f"/review/{link['token']}"
    data = client.get(url).json()
    assert data["brand_name"] == BRAND["name"]
    assert {p["id"] for p in data["posts"]} == {p["id"] for p in posts[:2]}  # alleen de gekozen posts
    first, second = data["posts"]

    ok = client.post(f"{url}/posts/{first['id']}", json={"decision": "approved", "revision": first["revision"]})
    assert ok.json()["state"] == "approved"
    assert client.get(f"/posts/{first['id']}", headers=owner).json()["status"] == "approved"

    ask = {"decision": "changes", "revision": second["revision"]}
    assert client.post(f"{url}/posts/{second['id']}", json=ask).status_code == 422  # toelichting verplicht
    changed = client.post(f"{url}/posts/{second['id']}", json=ask | {"comment": "Noem de actie"}).json()
    assert changed["state"] == "changes" and changed["comment"] == "Noem de actie"

    detail = client.get(f"/posts/{second['id']}", headers=owner).json()
    assert detail["status"] == "concept" and detail["feedback"][0]["comment"] == "Noem de actie"
    feedback = client.get("/dashboard", headers=owner).json()["feedback"]
    assert [f["decision"] for f in feedback] == ["changes", "approved"]
    progress = client.get(f"/brands/{brand['id']}/approval-links", headers=owner).json()[0]
    assert (progress["total"], progress["approved"], progress["changes"]) == (2, 1, 1)
    assert "token" not in progress

    with Session(engine) as db:
        assert db.scalars(select(ApprovalLink)).one().token_hash != link["token"]


def test_client_cannot_approve_an_outdated_version(client, owner, link):
    url = f"/review/{link['token']}"
    seen = client.get(url).json()["posts"][0]
    client.post(f"{url}/posts/{seen['id']}", json={"decision": "changes", "revision": seen["revision"], "comment": "Korter"})
    client.patch(f"/posts/{seen['id']}", json={"hook": "Aangepast", "body": "Nieuw", "hashtags": []}, headers=owner)

    stale = client.post(f"{url}/posts/{seen['id']}", json={"decision": "approved", "revision": seen["revision"]})
    assert stale.status_code == 409 and stale.json()["detail"] == "post_changed"
    fresh = next(p for p in client.get(url).json()["posts"] if p["id"] == seen["id"])
    assert fresh["state"] == "open" and fresh["hook"] == "Aangepast"  # opnieuw te beoordelen
    ok = client.post(f"{url}/posts/{seen['id']}", json={"decision": "approved", "revision": fresh["revision"]})
    assert ok.status_code == 200
    again = client.post(f"{url}/posts/{seen['id']}", json={"decision": "approved", "revision": fresh["revision"]})
    assert again.json()["detail"] == "already_reviewed"


def test_link_gives_no_access_to_other_posts(client, owner, posts, link):
    other = posts[2]["id"]
    response = client.post(f"/review/{link['token']}/posts/{other}", json={"decision": "approved", "revision": "x"})
    assert response.status_code == 404
    assert client.get(f"/posts/{other}", headers=owner).json()["status"] == "concept"


def test_expired_revoked_and_unknown_links(client, owner, brand, link, engine, auth_headers):
    assert client.get("/review/onzin").status_code == 404
    stranger = auth_headers(email="tweede@voorbeeld.nl")
    revoke = f"/brands/{brand['id']}/approval-links/{link['id']}"
    assert client.delete(revoke, headers=stranger).status_code == 404
    with Session(engine) as db:
        db.scalars(select(ApprovalLink)).one().expires_at = datetime.now(UTC) - timedelta(minutes=1)
        db.commit()
    assert client.get(f"/review/{link['token']}").status_code == 404
    assert client.delete(revoke, headers=owner).status_code == 204


def test_link_only_for_own_concepts(client, owner, brand, posts, auth_headers):
    url = f"/brands/{brand['id']}/approval-links"
    client.post(f"/posts/{posts[0]['id']}/status", json={"status": "rejected"}, headers=owner)
    assert client.post(url, json={"post_ids": [posts[0]["id"]]}, headers=owner).status_code == 404
    stranger = auth_headers(email="tweede@voorbeeld.nl")
    assert client.post(url, json={"post_ids": [posts[1]["id"]]}, headers=stranger).status_code == 404


# ---------- Weekplan ----------


def next_monday() -> date:
    today = date.today()
    return today + timedelta(days=7 - today.weekday())


def test_slots_follow_dutch_time():
    winter = week_slots(Platform.LINKEDIN, 1, date(2026, 12, 21))
    summer = week_slots(Platform.LINKEDIN, 1, date(2027, 7, 5))
    assert winter == [datetime(2026, 12, 22, 7, 30, tzinfo=UTC)]
    assert summer == [datetime(2027, 7, 6, 6, 30, tzinfo=UTC)]


def test_week_plan_proposes_and_schedules_after_approval(client, owner, brand, writer):
    data = {"brand_id": brand["id"], "platforms": ["linkedin", "x"], "posts_per_platform": 2, "week_start": next_monday().isoformat()}
    response = client.post("/week-plan", json=data, headers=owner)
    assert response.status_code == 201, response.text
    posts = response.json()["posts"]
    assert len(posts) == 4 and all(p["status"] == "concept" and p["scheduled_at"] for p in posts)
    assert client.get("/dashboard", headers=owner).json()["scheduled_upcoming"] == 0  # nog maar een voorstel

    # Een voorstel mag verzet worden
    moved = (datetime.now(UTC) + timedelta(days=10)).isoformat()
    assert client.put(f"/posts/{posts[0]['id']}/schedule", json={"scheduled_at": moved}, headers=owner).status_code == 200

    ids = [p["id"] for p in posts]
    approved = client.post("/posts/bulk-status", json={"post_ids": ids, "status": "approved"}, headers=owner).json()
    assert all(p["status"] == "approved" and p["scheduled_at"] for p in approved)
    assert client.get("/dashboard", headers=owner).json()["scheduled_upcoming"] == 4


def test_week_plan_refuses_past_weeks_and_other_days(client, owner, brand, writer):
    data = {"brand_id": brand["id"], "platforms": ["x"], "posts_per_platform": 1}
    past = client.post("/week-plan", json=data | {"week_start": "2026-01-05"}, headers=owner)
    assert past.json()["detail"] == "week_already_started"
    tuesday = (next_monday() + timedelta(days=1)).isoformat()
    assert client.post("/week-plan", json=data | {"week_start": tuesday}, headers=owner).status_code == 422
    assert writer.calls == []


def test_late_approval_does_not_publish_immediately(client, owner, posts, engine):
    change(engine, posts[0]["id"], scheduled_at=datetime.now(UTC) - timedelta(hours=1))
    approved = client.post(f"/posts/{posts[0]['id']}/status", json={"status": "approved"}, headers=owner).json()
    assert approved["status"] == "approved" and approved["scheduled_at"] is None


def test_bulk_status_is_all_or_nothing(client, owner, posts):
    ids = [posts[0]["id"], 9999]
    assert client.post("/posts/bulk-status", json={"post_ids": ids, "status": "approved"}, headers=owner).status_code == 404
    assert client.get(f"/posts/{posts[0]['id']}", headers=owner).json()["status"] == "concept"


# ---------- Geplaatste posts en aandachtspunten ----------


def test_published_posts_are_done(client, owner, posts, engine):
    now = datetime.now(UTC)
    post_id = posts[0]["id"]
    change(engine, post_id, status="approved", published_at=now)

    dashboard = client.get("/dashboard", headers=owner).json()
    assert dashboard["approved_unscheduled"] == 0 and dashboard["attention"] == []

    def ids(**params):
        return [p["id"] for p in client.get("/posts", params=params, headers=owner).json()]

    assert ids(status="approved", scheduled="false") == []
    assert ids(published="true") == [post_id] and post_id not in ids(published="false")
    window = {"start": (now - timedelta(hours=1)).isoformat(), "end": (now + timedelta(hours=1)).isoformat()}
    assert ids(**window) == [post_id]  # blijft zichtbaar in de kalender

    for method, path, body in [
        ("post", "status", {"status": "concept"}),
        ("put", "schedule", {"scheduled_at": (now + timedelta(days=1)).isoformat()}),
        ("post", "regenerate", {"instructions": ""}),
    ]:
        response = getattr(client, method)(f"/posts/{post_id}/{path}", json=body, headers=owner)
        assert response.status_code == 409 and response.json()["detail"] == "already_published"


def test_dashboard_shows_failed_and_overdue_posts(client, owner, posts, engine):
    now = datetime.now(UTC)
    failed, overdue, recent = (p["id"] for p in posts)
    change(engine, failed, status="approved", scheduled_at=now, publish_error="connection_expired")
    change(engine, overdue, status="approved", scheduled_at=now - timedelta(hours=1))
    change(engine, recent, status="approved", scheduled_at=now - timedelta(minutes=1))
    attention = client.get("/dashboard", headers=owner).json()["attention"]
    assert {p["id"] for p in attention} == {failed, overdue}


# ---------- AI-context en merkvoorstel ----------


def test_history_reaches_the_writer_and_prompt(client, owner, brand, posts, writer):
    client.post(f"/posts/{posts[0]['id']}/status", json={"status": "approved"}, headers=owner)
    client.post(f"/posts/{posts[1]['id']}/status", json={"status": "rejected"}, headers=owner)
    client.post("/generate", json={"brand_id": brand["id"], "platforms": ["x"]}, headers=owner)
    history = writer.history
    assert posts[0]["hook"] in history.recent_hooks and posts[1]["hook"] not in history.recent_hooks
    assert len(history.approved) == 1 and posts[0]["body"] in history.approved[0]

    from app.models import Brand

    model = Brand(name="M", usps=[], avoid_terms=[], content_language="nl", example_posts="Zo schrijven wij")
    prompt = prompts.generate_prompt(model, Platform.X, 1, None, None, history)
    assert posts[0]["hook"] in prompt and "Zo schrijven wij" in prompt and "{{" not in prompt


def test_suggest_brand(client, owner, writer, monkeypatch):
    monkeypatch.setattr("app.routers.brands.fetch_source_text", lambda url: f"Tekst van {url}")
    writer.suggest_brand = lambda text: BrandSuggestion(name=text, target_audience="a", tone_of_voice="b", usps=["c"])
    body = {"website_url": "https://deboon.nl"}
    assert client.post("/brands/suggest", json=body, headers=owner).json()["name"] == "Tekst van https://deboon.nl/"
    assert client.post("/brands/suggest", json=body).status_code == 401
    assert client.get("/brands", headers=owner).json() == []  # niets opgeslagen


# ---------- Wachtlijst ----------


def test_waitlist(client, engine, monkeypatch):
    assert client.post("/waitlist", json={"email": "Klant@Voorbeeld.nl", "role": "bureau"}).status_code == 204
    assert client.post("/waitlist", json={"email": "klant@voorbeeld.nl"}).status_code == 204  # verklapt niets
    assert client.post("/waitlist", json={"email": "geen-adres"}).status_code == 422
    with Session(engine) as db:
        signup = db.scalars(select(WaitlistSignup)).one()
        assert (signup.email, signup.role) == ("klant@voorbeeld.nl", "bureau")
    monkeypatch.setattr("app.routers.waitlist.MAX_PER_DAY", 1)
    assert client.post("/waitlist", json={"email": "ander@voorbeeld.nl"}).status_code == 429
