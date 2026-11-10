from __future__ import annotations

from calendar import monthrange
from datetime import date, timedelta
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.timeutil import shanghai_today
from app.models import OutdoorLog, Profile
from app.repositories.outdoor import daily_total, deduplicated_outdoor_minutes
from app.schemas.api import DailyMetrics, PeriodMetrics

CHECKIN_MINUTES = 30
PeriodType = Literal["week", "month"]


def calculate_daily_metrics(db: Session, profile: Profile, target_date: date) -> DailyMetrics:
    total = daily_total(db, profile.id, target_date)
    goal = profile.daily_outdoor_goal_minutes
    return DailyMetrics(
        profile_id=profile.id,
        date=target_date,
        outdoor_minutes=total,
        daily_goal_minutes=goal,
        remaining_minutes=max(goal - total, 0),
        goal_met=total >= goal,
    )


def period_bounds(period_type: PeriodType, target_date: date) -> tuple[date, date]:
    if period_type == "week":
        start = target_date - timedelta(days=target_date.weekday())
        return start, start + timedelta(days=6)
    if period_type == "month":
        start = target_date.replace(day=1)
        return start, target_date.replace(day=monthrange(target_date.year, target_date.month)[1])
    raise ValueError(f"unsupported period type: {period_type}")


def previous_period_bounds(period_type: PeriodType, start: date) -> tuple[date, date]:
    if period_type == "week":
        end = start - timedelta(days=1)
        return end - timedelta(days=6), end
    if period_type == "month":
        previous_end = start - timedelta(days=1)
        previous_start = previous_end.replace(day=1)
        return previous_start, previous_end
    raise ValueError(f"unsupported period type: {period_type}")


def _daily_totals(db: Session, profile_id: int, start: date, end: date) -> dict[date, int]:
    rows = db.execute(
        select(OutdoorLog.date, OutdoorLog.start_time, OutdoorLog.end_time, OutdoorLog.duration_minutes)
        .where(OutdoorLog.profile_id == profile_id, OutdoorLog.date >= start, OutdoorLog.date <= end)
        .order_by(OutdoorLog.date)
    )
    grouped: dict[date, list[tuple]] = {}
    for logged_date, start_time, end_time, duration in rows:
        grouped.setdefault(logged_date, []).append((start_time, end_time, duration))
    return {logged_date: deduplicated_outdoor_minutes(day_rows) for logged_date, day_rows in grouped.items()}


def _longest_streak(checkin_dates: set[date]) -> int:
    longest = current = 0
    previous: date | None = None
    for item in sorted(checkin_dates):
        if previous is not None and item == previous + timedelta(days=1):
            current += 1
        else:
            current = 1
        longest = max(longest, current)
        previous = item
    return longest


def _relative_change(current: int, previous: int) -> float | None:
    if previous == 0:
        return None
    return round((current - previous) / previous, 4)


def calculate_period_metrics(
    db: Session,
    profile: Profile,
    period_type: PeriodType,
    target_date: date,
) -> PeriodMetrics:
    start, calendar_end = period_bounds(period_type, target_date)
    today = shanghai_today()
    # Any date inside the current calendar week/month must represent the same
    # partial period. API callers are not required to pass exactly today's
    # date, and including future zero-value days would understate averages.
    is_current_period = start <= today <= calendar_end
    end = today if is_current_period else calendar_end
    previous_start, previous_calendar_end = previous_period_bounds(period_type, start)
    days = (end - start).days + 1
    previous_end = (
        min(previous_calendar_end, previous_start + timedelta(days=days - 1))
        if is_current_period
        else previous_calendar_end
    )
    totals = _daily_totals(db, profile.id, start, end)
    previous_totals = _daily_totals(db, profile.id, previous_start, previous_end)
    day_values = [totals.get(start + timedelta(days=offset), 0) for offset in range(days)]
    goal = profile.daily_outdoor_goal_minutes
    weekday_values = [value for offset, value in enumerate(day_values) if (start + timedelta(days=offset)).weekday() < 5]
    weekend_values = [value for offset, value in enumerate(day_values) if (start + timedelta(days=offset)).weekday() >= 5]
    checkins = {day for day, value in totals.items() if value >= CHECKIN_MINUTES}
    total = sum(day_values)
    previous_total = sum(previous_totals.values())
    return PeriodMetrics(
        profile_id=profile.id,
        period_type=period_type,
        start_date=start,
        end_date=end,
        days_in_period=days,
        outdoor_total_minutes=total,
        daily_average_minutes=round(total / days, 2),
        goal_days=sum(value >= goal for value in day_values),
        checkin_days=len(checkins),
        longest_streak=_longest_streak(checkins),
        weekday_average_minutes=round(sum(weekday_values) / len(weekday_values), 2) if weekday_values else 0,
        weekend_average_minutes=round(sum(weekend_values) / len(weekend_values), 2) if weekend_values else 0,
        period_over_period_change=_relative_change(total, previous_total),
    )
