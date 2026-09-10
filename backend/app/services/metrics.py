from datetime import date

from sqlalchemy.orm import Session

from app.models import Profile
from app.repositories.outdoor import daily_total
from app.schemas.api import DailyMetrics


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

