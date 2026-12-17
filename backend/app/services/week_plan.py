"""Verdeelt de posts van een week over dagen en tijden (Nederlandse tijd)."""

from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from app.models import Platform

TIME_ZONE = ZoneInfo("Europe/Amsterdam")

# Dagen (0 = maandag) bij 1 t/m 5 posts per week: gelijkmatig verdeeld over de werkweek
DAYS = {1: [1], 2: [1, 3], 3: [0, 2, 4], 4: [0, 1, 3, 4], 5: [0, 1, 2, 3, 4]}

# Praktische standaardtijden, geen gemeten "beste" tijden; de gebruiker kan elk moment nog verzetten
TIMES = {
    Platform.LINKEDIN: time(8, 30),
    Platform.X: time(9, 30),
    Platform.INSTAGRAM: time(12, 0),
    Platform.TIKTOK: time(18, 30),
    Platform.FACEBOOK: time(19, 30),
}


def week_slots(platform: Platform, count: int, week_start: date) -> list[datetime]:
    """Momenten in UTC voor `count` posts in de week die op maandag `week_start` begint."""
    return [
        datetime.combine(week_start + timedelta(days=day), TIMES[platform], TIME_ZONE).astimezone(UTC)
        for day in DAYS[count]
    ]
