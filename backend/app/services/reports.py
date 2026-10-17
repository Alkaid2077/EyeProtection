from __future__ import annotations

from datetime import date

from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import Profile
from app.schemas.api import DailyReport, PeriodMetrics, PeriodReport
from app.services.ai_providers import get_llm_provider
from app.services.metrics import PeriodType, calculate_daily_metrics, calculate_period_metrics


def build_daily_report(db: Session, profile: Profile, target_date: date) -> DailyReport:
    metrics = calculate_daily_metrics(db, profile, target_date)
    if metrics.goal_met:
        suggestion = "今天的户外目标已完成，按孩子状态轻松活动即可。"
    elif metrics.outdoor_minutes >= 30:
        suggestion = f"今天已获得有效打卡，还差 {metrics.remaining_minutes} 分钟可以完成每日目标。"
    elif metrics.outdoor_minutes > 0:
        suggestion = f"今天已有户外记录，再安排 {metrics.remaining_minutes} 分钟左右即可。"
    else:
        suggestion = "今天还没有户外记录，可以先安排一小段轻松的户外活动。"
    return DailyReport(
        profile_id=profile.id,
        date=target_date,
        outdoor_minutes=metrics.outdoor_minutes,
        daily_goal_minutes=metrics.daily_goal_minutes,
        goal_met=metrics.goal_met,
        checkin_earned=metrics.outdoor_minutes >= 30,
        suggestion=suggestion,
    )


def _template_interpretation(metrics: PeriodMetrics) -> str:
    period_label = "本周" if metrics.period_type == "week" else "本月"
    if metrics.outdoor_total_minutes == 0:
        return f"{period_label}还没有户外记录，可以从一次轻松的户外活动开始。"
    change_text = ""
    if metrics.period_over_period_change is not None:
        percentage = round(metrics.period_over_period_change * 100)
        if percentage > 0:
            change_text = f"，比上一周期增加约 {percentage}%"
        elif percentage < 0:
            change_text = f"，比上一周期减少约 {abs(percentage)}%"
        else:
            change_text = "，与上一周期基本持平"
    else:
        # A new profile has no previous period to compare with. Keep the
        # report encouraging and explicit rather than implying that the
        # comparison failed or that activity decreased.
        previous_label = "上周" if metrics.period_type == "week" else "上月"
        change_text = f"，这是第一{'周' if metrics.period_type == 'week' else '个月'}，暂时没有{previous_label}记录可对比"
    return (
        f"{period_label}共记录 {metrics.outdoor_total_minutes} 分钟户外活动，"
        f"有 {metrics.goal_days} 天达到每日目标、{metrics.checkin_days} 天获得有效打卡，"
        f"最长连续 {metrics.longest_streak} 天{change_text}。"
    )


def _report_payload(metrics: PeriodMetrics) -> dict:
    data = metrics.model_dump()
    data["change_vs_last_week"] = metrics.period_over_period_change if metrics.period_type == "week" else None
    data["change_vs_last_month"] = metrics.period_over_period_change if metrics.period_type == "month" else None
    return data


async def build_period_report(db: Session, profile: Profile, period_type: PeriodType, target_date: date) -> PeriodReport:
    metrics = calculate_period_metrics(db, profile, period_type, target_date)
    interpretation = _template_interpretation(metrics)
    source = "template"
    settings = get_settings()
    if not settings.report_ai_enabled:
        data = _report_payload(metrics)
        data.update(interpretation=interpretation, interpretation_source=source)
        return PeriodReport.model_validate(data)
    try:
        interpretation = await get_llm_provider(settings.llm_provider).generate_report(_report_payload(metrics))
        source = "llm"
    except Exception:
        # Report interpretation is optional; deterministic metrics remain available.
        pass
    data = _report_payload(metrics)
    data.update(interpretation=interpretation, interpretation_source=source)
    return PeriodReport.model_validate(data)
