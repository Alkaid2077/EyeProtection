from __future__ import annotations

from calendar import monthrange
from datetime import date
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import OutdoorLog, Profile
from app.repositories.outdoor import deduplicated_outdoor_minutes
from app.schemas.api import LeaderboardEntry, MonthlyBadge, MonthlyLeaderboard

CHECKIN_MINUTES = 30

BadgeCode = Literal["5-days", "10-days", "20-days", "28-days"]

_BADGES: tuple[tuple[BadgeCode, str, int], ...] = (
    ("5-days", "初见阳光", 5),
    ("10-days", "户眼侠小队员", 10),
    ("20-days", "阳光达人", 20),
    ("28-days", "满月户眼侠者", 28),
)


def month_start(target: date) -> date:
    return target.replace(day=1)


def month_end(target: date) -> date:
    return target.replace(day=monthrange(target.year, target.month)[1])


def _checkin_days(db: Session, profile_ids: list[int], start: date, end: date) -> dict[int, int]:
    """Return check-in counts using the same de-duplicated daily totals as metrics."""
    if not profile_ids:
        return {}
    rows = db.execute(
        select(
            OutdoorLog.profile_id,
            OutdoorLog.date,
            OutdoorLog.start_time,
            OutdoorLog.end_time,
            OutdoorLog.duration_minutes,
        ).where(
            OutdoorLog.profile_id.in_(profile_ids),
            OutdoorLog.date >= start,
            OutdoorLog.date <= end,
        )
    )
    daily: dict[tuple[int, date], list[tuple]] = {}
    for profile_id, logged_date, start_time, end_time, duration in rows:
        key = (int(profile_id), logged_date)
        daily.setdefault(key, []).append((start_time, end_time, duration))
    counts = {profile_id: 0 for profile_id in profile_ids}
    for (profile_id, _), day_rows in daily.items():
        total = deduplicated_outdoor_minutes(day_rows)
        if total >= CHECKIN_MINUTES:
            counts[profile_id] = counts.get(profile_id, 0) + 1
    return counts


def _rank(score: int, scores: list[int]) -> int:
    # Competition ranking: equal scores share a rank; no total-minute tie-break.
    return 1 + sum(other > score for other in scores)


def _badges(days: int) -> list[MonthlyBadge]:
    return [
        MonthlyBadge(code=code, title=title, days_required=required, earned=days >= required)
        for code, title, required in _BADGES
    ]


def build_monthly_leaderboard(
    db: Session,
    profile: Profile,
    board_type: str,
    target_date: date,
) -> MonthlyLeaderboard:
    if board_type not in {"friend", "national"}:
        raise ValueError("unsupported leaderboard type")
    start, end = month_start(target_date), month_end(target_date)
    if board_type == "friend":
        # There is no social graph yet. The honest fallback is the current
        # parent's own profile set, clearly labelled in the response.
        profiles = list(
            db.scalars(select(Profile).where(Profile.user_id == profile.user_id).order_by(Profile.id)).all()
        )
        scope_note = "当前账户档案榜（暂未建立好友关系）"
    else:
        profiles = list(
            db.scalars(
                select(Profile).where(
                    Profile.leaderboard_enabled.is_(True),
                    Profile.leaderboard_display_nickname.is_not(None),
                ).order_by(Profile.id)
            ).all()
        )
        scope_note = "全国匿名榜仅展示主动开启的昵称与有效打卡天数"

    score_profile_ids = list({profile.id, *(item.id for item in profiles)})
    scores = _checkin_days(db, score_profile_ids, start, end)
    score_values = [scores.get(item.id, 0) for item in profiles]
    entries_with_sort = [
        (
            item,
            scores.get(item.id, 0),
            _rank(scores.get(item.id, 0), score_values),
            (item.leaderboard_display_nickname or item.nickname) if board_type == "national" else item.nickname,
        )
        for item in profiles
    ]
    entries_with_sort.sort(key=lambda item: (-item[1], item[3].casefold(), item[0].id))
    entries = [
        LeaderboardEntry(display_nickname=display_nickname, checkin_days=score, rank=rank)
        for item, score, rank, display_nickname in entries_with_sort
    ]
    current_score = scores.get(profile.id, 0)
    current_rank = _rank(current_score, score_values) if any(item.id == profile.id for item in profiles) else None
    return MonthlyLeaderboard(
        profile_id=profile.id,
        month=start,
        board_type=board_type,  # type: ignore[arg-type]
        scope_note=scope_note,
        opted_in=profile.leaderboard_enabled,
        entries=entries,
        current_checkin_days=current_score,
        current_rank=current_rank,
        badges=_badges(current_score),
    )
