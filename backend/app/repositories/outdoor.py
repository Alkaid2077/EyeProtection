from collections.abc import Iterable
from datetime import date, time

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import FamilyBinding, OutdoorLog, Profile


def deduplicated_outdoor_minutes(
    rows: Iterable[tuple[time | None, time | None, int]],
) -> int:
    """Sum outdoor minutes without double-counting overlapping timed rows.

    Timed rows describe intervals on one calendar day, so their union is the
    reliable amount of elapsed outdoor time.  Rows without a complete valid
    interval cannot be placed on that timeline and remain conservatively
    additive.  This also prevents an ``auto_plan`` estimate and a later real
    manual/timer/location row for the same slot from inflating metrics.
    """

    intervals: list[tuple[int, int]] = []
    untimed_total = 0
    for start_time, end_time, duration in rows:
        minutes = int(duration or 0)
        if start_time is None or end_time is None:
            untimed_total += minutes
            continue
        start = start_time.hour * 60 + start_time.minute
        end = end_time.hour * 60 + end_time.minute
        if end <= start:
            # The API rejects malformed ranges, but preserve legacy rows
            # rather than silently dropping their recorded duration.
            untimed_total += minutes
            continue
        intervals.append((start, end))

    timed_total = 0
    current_start: int | None = None
    current_end: int | None = None
    for start, end in sorted(intervals):
        if current_start is None:
            current_start, current_end = start, end
            continue
        if start <= current_end:
            current_end = max(current_end, end)
            continue
        timed_total += current_end - current_start
        current_start, current_end = start, end
    if current_start is not None and current_end is not None:
        timed_total += current_end - current_start
    return timed_total + untimed_total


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
    rows = db.execute(
        select(OutdoorLog.start_time, OutdoorLog.end_time, OutdoorLog.duration_minutes).where(
            OutdoorLog.profile_id == profile_id, OutdoorLog.date == target_date
        )
    ).all()
    return deduplicated_outdoor_minutes(rows)
