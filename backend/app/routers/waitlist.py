"""Aanmelden voor toegang via de landingspagina."""

from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db, utcnow
from app.models import WaitlistSignup
from app.schemas import WaitlistIn

router = APIRouter(tags=["waitlist"])

# Rem op misbruik: een script kan de tabel niet onbeperkt vullen
MAX_PER_DAY = 300


@router.post("/waitlist", status_code=status.HTTP_204_NO_CONTENT)
def join_waitlist(data: WaitlistIn, db: Session = Depends(get_db)):
    """Antwoordt altijd hetzelfde, ook als het adres al op de lijst staat; zo is niet te achterhalen wie erop staat."""
    email = data.email.strip().lower()
    if db.scalar(select(WaitlistSignup.id).where(WaitlistSignup.email == email)) is None:
        since = utcnow() - timedelta(days=1)
        today = db.scalar(select(func.count(WaitlistSignup.id)).where(WaitlistSignup.created_at >= since)) or 0
        if today >= MAX_PER_DAY:
            raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "waitlist_busy")
        db.add(WaitlistSignup(email=email, role=data.role))
        try:
            db.commit()
        except IntegrityError:
            db.rollback()  # tegelijk twee keer verstuurd
    return Response(status_code=status.HTTP_204_NO_CONTENT)
