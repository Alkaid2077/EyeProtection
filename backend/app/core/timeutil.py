"""China-standard-day helpers.

Users are all in the Asia/Shanghai zone (UTC+8, no DST since 1991). Cloud
containers may boot in UTC, so ``date.today()`` can lag the user's local day
between 00:00 and 08:00 Beijing time. Every "which calendar day is it"
decision (quota rollover, current-period detection, family today totals,
weather daily counter) must use the Beijing day instead of the server's
local date.

A fixed UTC+8 offset is intentional: it avoids a ``tzdata`` dependency and
matches the user base; wall-clock timestamps stored in SQLite remain naive.
"""

from datetime import date, datetime, timedelta, timezone

SHANGHAI_TZ = timezone(timedelta(hours=8))


def shanghai_now() -> datetime:
    """Aware current instant in the Beijing zone."""
    return datetime.now(tz=SHANGHAI_TZ)


def shanghai_today() -> date:
    """Calendar date in the Beijing zone."""
    return shanghai_now().date()
