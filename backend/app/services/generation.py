"""Posts laten schrijven en opslaan. Gedeeld door "Genereren" en het weekplan."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Brand, GenerationRun, Platform, Post, PostStatus, SourceType, VersionOrigin
from app.services import connections as connection_service
from app.services import posts as post_service
from app.services.ai.platforms import full_text
from app.services.ai.prompts import History
from app.services.ai.writer import BaseWriter

RECENT_HOOKS = 20
APPROVED_EXAMPLES = 4
EXAMPLE_CHARS = 700


def history(db: Session, brand: Brand) -> History:
    """Recente openingszinnen (niet herhalen) en goedgekeurde posts (zo hoort het te klinken)."""
    recent = select(Post).where(Post.brand_id == brand.id).order_by(Post.id.desc())
    hooks = db.scalars(recent.where(Post.status != PostStatus.REJECTED).limit(RECENT_HOOKS))
    approved = db.scalars(recent.where(Post.status == PostStatus.APPROVED).limit(APPROVED_EXAMPLES))
    return History(
        recent_hooks=[p.hook for p in hooks if p.hook],
        approved=[full_text(p.hook, p.body, [])[:EXAMPLE_CHARS] for p in approved],
    )


def create_posts(
    db: Session,
    writer: BaseWriter,
    brand: Brand,
    platforms: list[Platform],
    count: int,
    *,
    source_type: SourceType = SourceType.NONE,
    source_url: str | None = None,
    source_text: str | None = None,
    instructions: str | None = None,
) -> tuple[GenerationRun, list[Post]]:
    """Schrijft de posts en voegt ze als concept toe. De aanroeper doet de commit."""
    result = writer.generate(brand, platforms, count, source_text, instructions, history(db, brand))

    run = GenerationRun(
        brand=brand,
        source_type=source_type,
        source_url=source_url,
        source_text=source_text,
        instructions=instructions,
        platforms=list(platforms),
        model=result.usage.model,
        input_tokens=result.usage.input_tokens,
        output_tokens=result.usage.output_tokens,
    )
    db.add(run)
    db.flush()  # run.id beschikbaar maken

    # LinkedIn-posts komen standaard op de standaardpagina van het merk (anders je eigen profiel)
    page = connection_service.default_page(brand)
    created: list[Post] = []
    for platform in platforms:  # volgorde zoals gekozen
        for draft in result.posts.get(platform, []):
            post = Post(brand=brand, platform=platform, generation_run_id=run.id, status=PostStatus.CONCEPT)
            if platform == Platform.LINKEDIN and page:
                post.publish_as = page.external_id
            post_service.set_content(post, draft.hook, draft.body, draft.hashtags, VersionOrigin.GENERATED)
            db.add(post)
            created.append(post)
    db.flush()
    return run, created
