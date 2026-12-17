"""Posts laten genereren door Claude op basis van een merkprofiel en optionele bron."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.auth import CurrentUser, get_current_user
from app.config import Settings, get_settings
from app.database import get_db, utcnow
from app.models import SourceType
from app.routers.brands import get_owned_brand
from app.schemas import GenerateIn, GenerateOut, WeekPlanIn
from app.services import generation as generation_service
from app.services import posts as post_service
from app.services.ai.prompts import load_prompt
from app.services.ai.writer import BaseWriter, get_writer
from app.services.source_fetcher import fetch_source_text
from app.services.week_plan import week_slots

router = APIRouter(tags=["generate"])


@router.post("/generate", response_model=GenerateOut, status_code=status.HTTP_201_CREATED)
def generate(
    data: GenerateIn,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
    writer: BaseWriter = Depends(get_writer),
):
    brand = get_owned_brand(data.brand_id, db, user)
    post_service.ensure_within_limit(db, user, settings)

    # Bron bepalen: opgehaalde webpagina of geplakte tekst
    source_url = str(data.source_url) if data.source_type == SourceType.URL else None
    if source_url:
        source_text = fetch_source_text(source_url)
    elif data.source_type == SourceType.TEXT:
        source_text = data.source_text
    else:
        source_text = None

    run, created = generation_service.create_posts(
        db,
        writer,
        brand,
        data.platforms,
        data.posts_per_platform,
        source_type=data.source_type,
        source_url=source_url,
        source_text=source_text,
        instructions=data.instructions,
    )
    db.commit()
    return GenerateOut(run_id=run.id, posts=[post_service.to_out(p) for p in created])


@router.post("/week-plan", response_model=GenerateOut, status_code=status.HTTP_201_CREATED)
def week_plan(
    data: WeekPlanIn,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
    writer: BaseWriter = Depends(get_writer),
):
    """Een week aan concepten met een voorgesteld moment. Pas na goedkeuring worden ze geplaatst."""
    brand = get_owned_brand(data.brand_id, db, user)
    post_service.ensure_within_limit(db, user, settings)
    slots = {p: week_slots(p, data.posts_per_platform, data.week_start) for p in data.platforms}
    if min(slot for times in slots.values() for slot in times) <= utcnow():
        raise HTTPException(422, "week_already_started")

    instructions = "\n".join(filter(None, [load_prompt("week_mix"), data.instructions]))
    run, created = generation_service.create_posts(
        db, writer, brand, data.platforms, data.posts_per_platform, instructions=instructions
    )
    for platform, times in slots.items():
        for post, moment in zip([p for p in created if p.platform == platform], times):
            post.scheduled_at = moment
    db.commit()
    return GenerateOut(run_id=run.id, posts=[post_service.to_out(p) for p in created])
