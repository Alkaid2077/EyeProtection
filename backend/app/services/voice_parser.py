from __future__ import annotations

import re
from datetime import date, time, timedelta

from app.schemas.voice import OutdoorParseResult

_UNSUPPORTED = ("论文", "作文", "代码", "股票", "聊天", "唱歌", "翻译")


def _date(text: str, today: date) -> date:
    if "前天" in text:
        return today - timedelta(days=2)
    if "昨天" in text:
        return today - timedelta(days=1)
    return today


def _time(hour: int, minute: int, afternoon: bool = False):
    if afternoon and hour < 12:
        hour += 12
    if not 0 <= hour <= 23 or not 0 <= minute <= 59:
        return None
    return hour, minute


def _extract_time_ranges(text: str):
    chinese = {"一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9, "十": 10, "十一": 11, "十二": 12}
    values = []
    for match in re.finditer(r"(上午|早上|中午|下午|晚上)?\s*(\d{1,2}|[一二三四五六七八九十]+)\s*(?:点|時|时)(?:(半)|(?:(\d{1,2})\s*分?))?", text):
        raw = match.group(2)
        hour = int(raw) if raw.isdigit() else chinese.get(raw)
        if hour is None:
            continue
        parsed = _time(hour, 30 if match.group(3) else int(match.group(4) or 0), (match.group(1) or "") in ("下午", "晚上"))
        if parsed:
            values.append(parsed)
    return values


def parse_outdoor_text(text: str, today: date | None = None) -> OutdoorParseResult:
    today = today or date.today()
    text = text.strip()
    if not text or len(text) > 1000 or any(word in text for word in _UNSUPPORTED):
        return OutdoorParseResult(valid=False, intent="unsupported")
    activity = "户外活动" if any(word in text for word in ("户外", "出去", "公园", "玩", "散步", "操场", "楼下", "小区", "活动", "待了")) else None
    if activity is None:
        return OutdoorParseResult(valid=False, intent="unsupported")
    duration = None
    minute_match = re.search(r"(\d+(?:\.5)?)\s*(分钟|分)", text)
    hour_match = re.search(r"(\d+(?:\.5)?|一|两|兩|二|半)\s*(?:个|個)?\s*(?:小时|小時|h)", text, re.I)
    if minute_match:
        duration = int(float(minute_match.group(1)))
    elif "一个半小时" in text or "一個半小時" in text:
        duration = 90
    elif "两个半小时" in text or "兩個半小時" in text:
        duration = 150
    elif hour_match:
        raw_number = hour_match.group(1)
        number = {"一": 1, "两": 2, "兩": 2, "二": 2, "半": 0.5}.get(raw_number)
        if number is None:
            number = float(raw_number)
        duration = int(number * 60)
    elif "半小时" in text or "半小時" in text:
        duration = 30
    if duration is not None and not 1 <= duration <= 1440:
        return OutdoorParseResult(
            valid=True, intent="outdoor_log", date=_date(text, today), needs_clarification=True,
            clarification_question="请提供 1 到 1440 分钟以内的户外活动时长。", activity=activity,
        )
    times = _extract_time_ranges(text)
    if len(times) >= 2 and times[0][0] >= 12 and times[1][0] < 12:
        times[1] = (times[1][0] + 12, times[1][1])
    start_time = end_time = None
    if len(times) >= 2:
        start_time = time(times[0][0], times[0][1])
        end_time = time(times[1][0], times[1][1])
        diff = (times[1][0] * 60 + times[1][1]) - (times[0][0] * 60 + times[0][1])
        if diff <= 0:
            return OutdoorParseResult(
                valid=True, intent="outdoor_log", date=_date(text, today), needs_clarification=True,
                clarification_question="请说同一天内的开始和结束时间，或直接说户外活动了多久。", activity=activity,
            )
        if duration is None:
            duration = diff
        elif duration != diff:
            return OutdoorParseResult(
                valid=True, intent="outdoor_log", date=_date(text, today), needs_clarification=True,
                clarification_question="开始和结束时间与时长不一致，请确认户外活动了多久。", activity=activity,
            )
    if duration is None:
        return OutdoorParseResult(
            valid=True, intent="outdoor_log", date=_date(text, today), needs_clarification=True,
            clarification_question="今天大约户外活动了多久？", activity=activity,
        )
    location = None
    loc = re.search(r"在([^，。,.；;\s]+?)(?:玩|活动|活動|散步|待|呆|了|$)", text)
    if loc:
        location = loc.group(1)[:100]
    return OutdoorParseResult(
        valid=True, intent="outdoor_log", date=_date(text, today), start_time=start_time, end_time=end_time,
        duration_minutes=duration, location=location, activity=activity,
    )
