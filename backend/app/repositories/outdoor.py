from datetime import date

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import OutdoorLog, Profile


def owned_profile(db: Session, profile_id: int, user_id: int) -> Profile | None:
    return db.scalar(select(Profile).where(Profile.id == profile_id, Profile.user_id == user_id))


def daily_total(db: Session, profile_id: int, target_date: date) -> int:
    value = db.scalar(
        select(func.coalesce(func.sum(OutdoorLog.duration_minutes), 0)).where(
            OutdoorLog.profile_id == profile_id, OutdoorLog.date == target_date
        )
    )
    return int(value or 0)

