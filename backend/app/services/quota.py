from datetime import date

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.timeutil import shanghai_today
from app.models import AIUsage


def usage_for(db: Session, user_id: int, day: date | None = None) -> AIUsage:
    day = day or shanghai_today()
    usage = db.scalar(select(AIUsage).where(AIUsage.user_id == user_id, AIUsage.date == day))
    if usage is None:
        usage = AIUsage(user_id=user_id, date=day, voice_parse_count=0)
        db.add(usage)
        try:
            db.flush()
        except IntegrityError:
            db.rollback()
            usage = db.scalar(select(AIUsage).where(AIUsage.user_id == user_id, AIUsage.date == day))
            if usage is None:
                raise
    return usage


def quota(db: Session, user_id: int) -> tuple[int, int]:
    usage = usage_for(db, user_id)
    db.commit()
    limit = get_settings().voice_daily_limit
    return usage.voice_parse_count, limit


def ensure_available(db: Session, user_id: int) -> None:
    used, limit = quota(db, user_id)
    if used >= limit:
        raise ValueError("今日智能语音次数已用完，仍可使用手动记录或户外计时。")


def consume(db: Session, user_id: int) -> tuple[int, int]:
    usage = usage_for(db, user_id)
    limit = get_settings().voice_daily_limit
    db.commit()
    result = db.execute(
        update(AIUsage)
        .where(AIUsage.id == usage.id, AIUsage.voice_parse_count < limit)
        .values(voice_parse_count=AIUsage.voice_parse_count + 1)
    )
    if result.rowcount != 1:
        db.rollback()
        raise ValueError("今日智能语音次数已用完，仍可使用手动记录或户外计时。")
    db.commit()
    used = db.scalar(select(AIUsage.voice_parse_count).where(AIUsage.id == usage.id))
    return int(used or 0), limit
