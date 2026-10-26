from datetime import date

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import FamilyBinding, OutdoorLog, Profile


def owned_profile(db: Session, profile_id: int, user_id: int) -> Profile | None:
    return db.scalar(select(Profile).where(Profile.id == profile_id, Profile.user_id == user_id))


def family_visible_profile(db: Session, profile_id: int, user_id: int) -> Profile | None:
    """Return the profile when ``user_id`` owns it OR is a bound parent; otherwise None.

    Used by read-only family endpoints: the parent can view the child's records
    but can never edit or delete them.
    """
    profile = owned_profile(db, profile_id, user_id)
    if profile is not None:
        return profile
    binding = db.scalar(
        select(FamilyBinding).where(
            FamilyBinding.profile_id == profile_id,
            FamilyBinding.parent_user_id == user_id,
        )
    )
    if binding is not None:
        return binding.profile
    return None


def daily_total(db: Session, profile_id: int, target_date: date) -> int:
    value = db.scalar(
        select(func.coalesce(func.sum(OutdoorLog.duration_minutes), 0)).where(
            OutdoorLog.profile_id == profile_id, OutdoorLog.date == target_date
        )
    )
    return int(value or 0)
