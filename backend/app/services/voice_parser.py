from __future__ import annotations

import re
from datetime import date, time, timedelta

from app.core.timeutil import shanghai_today
from app.schemas.voice import OutdoorParseResult

_UNSUPPORTED = ("论文", "作文", "代码", "股票", "聊天", "唱歌", "翻译")
_DURATION_NUMBER = r"\d+(?:\.\d+)?|[零〇一二两兩三四五六七八九十百]+"


def _number(raw: str) -> float | None:
    normalized = raw.replace("兩", "两").replace("〇", "零")
    try:
        return float(normalized)
    except ValueError:
        pass
    digits = {"零": 0, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}
    units = {"十": 10, "百": 100}
    total = current = 0
    for character in normalized:
        if character in digits:
            current = digits[character]
        elif character in units:
            total += (current or 1) * units[character]
            current = 0
        else:
            return None
    return float(total + current)


def _duration_minutes(text: str) -> int | None:
    hour_unit = r"(?:小时|小時|钟头|鐘頭|h)"
    half_before = re.search(rf"({_DURATION_NUMBER})\s*(?:个|個)?\s*半\s*{hour_unit}", text, re.I)
    if half_before:
        hours = _number(half_before.group(1))
        total_minutes = (hours + 0.5) * 60 if hours is not None else None
        return int(total_minutes) if total_minutes is not None and total_minutes.is_integer() else None

    hour_match = re.search(rf"({_DURATION_NUMBER})\s*(?:个|個)?\s*{hour_unit}", text, re.I)
    if hour_match:
        hours = _number(hour_match.group(1))
        if hours is None:
            return None
        tail = text[hour_match.end():]
        if re.match(r"\s*半", tail):
            total_minutes = hours * 60 + 30
            return int(total_minutes) if total_minutes.is_integer() else None
        tail_minutes = re.match(rf"\s*(?:零|又)?\s*({_DURATION_NUMBER})\s*(?:分钟|分鐘|分)", tail)
        minutes = _number(tail_minutes.group(1)) if tail_minutes else 0
        total_minutes = hours * 60 + (minutes or 0)
        return int(total_minutes) if total_minutes.is_integer() else None

    if "半小时" in text or "半小時" in text or "半钟头" in text or "半鐘頭" in text:
        return 30
    minute_matches = list(re.finditer(rf"({_DURATION_NUMBER})\s*(?:分钟|分鐘|分)", text))
    minute_values = [_number(match.group(1)) for match in minute_matches]
    if len(minute_values) > 1 and len(set(minute_values)) > 1:
        return None
    value = minute_values[0] if minute_values else None
    return int(value) if value is not None else None


def _has_ambiguous_duration(text: str) -> bool:
    """Reject fractional minute claims and distinct durations across units."""
    unit = r"(?:小时|小時|钟头|鐘頭|h)"
    candidates: list[float] = []
    consumed_minutes: list[tuple[int, int]] = []

    for match in re.finditer(rf"({_DURATION_NUMBER})\s*(?:个|個)?\s*半\s*{unit}", text, re.I):
        hours = _number(match.group(1))
        if hours is not None:
            total_minutes = (hours + 0.5) * 60
            if not total_minutes.is_integer():
                return True
            candidates.append(total_minutes)
        consumed_minutes.append(match.span())

    for match in re.finditer(rf"半\s*{unit}", text, re.I):
        if any(start <= match.start() < end for start, end in consumed_minutes):
            continue
        candidates.append(30)

    for match in re.finditer(rf"({_DURATION_NUMBER})\s*(?:个|個)?\s*{unit}", text, re.I):
        if any(start <= match.start() < end for start, end in consumed_minutes):
            continue
        hours = _number(match.group(1))
        if hours is None:
            continue
        tail = text[match.end():]
        if re.match(r"\s*半", tail):
            value = hours * 60 + 30
            half_match = re.match(r"\s*半", tail)
            if half_match:
                consumed_minutes.append((match.end(), match.end() + half_match.end()))
        else:
            value = hours * 60
        if not value.is_integer():
            return True
        tail_minutes = re.match(rf"\s*(?:零|又)?\s*({_DURATION_NUMBER})\s*(?:分钟|分鐘|分)", tail)
        if tail_minutes:
            tail_value = _number(tail_minutes.group(1))
            consumed_minutes.append((match.end(), match.end() + tail_minutes.end()))
            if tail_value is not None:
                if not tail_value.is_integer():
                    return True
                value += tail_value
            if not value.is_integer():
                return True
        candidates.append(value)

    for match in re.finditer(rf"({_DURATION_NUMBER})\s*(?:分钟|分鐘|分)", text):
        if any(start <= match.start() < end for start, end in consumed_minutes):
            continue
        minutes = _number(match.group(1))
        if minutes is None:
            continue
        if not minutes.is_integer():
            return True
        candidates.append(minutes)

    return len(set(candidates)) > 1


def has_explicit_duration(text: str) -> bool:
    """Whether the transcript already contains a duration claim the rule parser must validate."""
    return bool(
        re.search(rf"(?:{_DURATION_NUMBER})\s*(?:分钟|分鐘|分|小时|小時|钟头|鐘頭|h)", text, re.I)
        or re.search(r"半\s*(?:小时|小時|钟头|鐘頭)", text)
        or re.fullmatch(_DURATION_NUMBER, text.strip().replace(" ", ""))
    )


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
    today = today or shanghai_today()
    text = text.strip()
    if not text or len(text) > 1000 or any(word in text for word in _UNSUPPORTED):
        return OutdoorParseResult(valid=False, intent="unsupported")
    has_outdoor_signal = any(word in text for word in ("户外", "出去", "公园", "玩", "散步", "操场", "楼下", "小区", "活动", "待了"))
    # Parse times before deciding whether the utterance is an outdoor record.
    # A bare time range is potentially a record, but it is not safe to infer
    # that (for example) a meeting was outdoor activity. Ask one clarification
    # question instead of treating it as unrelated input.
    times = _extract_time_ranges(text)
    duration = _duration_minutes(text)
    # Accept an ASR result containing only a number (e.g. "六十") as minutes.
    # Requiring the whole utterance to be numeric prevents date/time/age numbers
    # embedded in ordinary speech from being mistaken for a duration.
    bare_number = re.fullmatch(_DURATION_NUMBER, text.replace(" ", ""))
    if bare_number:
        bare_value = _number(bare_number.group(0))
        if bare_value is not None and not bare_value.is_integer():
            return OutdoorParseResult(
                valid=True, intent="outdoor_log", date=_date(text, today), needs_clarification=True,
                clarification_question="请提供整数分钟的户外活动时长。",
            )
        duration = int(bare_value) if bare_value is not None else None
        has_outdoor_signal = True
    if _has_ambiguous_duration(text):
        return OutdoorParseResult(
            valid=True, intent="outdoor_log", date=_date(text, today), needs_clarification=True,
            clarification_question="时长有冲突或不是整数分钟，请重新说一个户外活动分钟数。",
        )
    # A duration is sufficient for a voice record. Location and activity are
    # optional legacy fields and must never gate a successful parse.
    if not has_outdoor_signal and duration is None:
        if len(times) >= 2:
            return OutdoorParseResult(
                valid=True,
                intent="outdoor_log",
                date=_date(text, today),
                needs_clarification=True,
                clarification_question="这段时间是户外活动吗？",
            )
        return OutdoorParseResult(valid=False, intent="unsupported")
    if duration is not None and not 1 <= duration <= 1440:
        return OutdoorParseResult(
            valid=True, intent="outdoor_log", date=_date(text, today), needs_clarification=True,
            clarification_question="请提供 1 到 1440 分钟以内的户外活动时长。",
        )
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
                clarification_question="请说同一天内的开始和结束时间，或直接说户外活动了多久。",
            )
        if duration is None:
            duration = diff
        elif duration != diff:
            return OutdoorParseResult(
                valid=True, intent="outdoor_log", date=_date(text, today), needs_clarification=True,
                clarification_question="开始和结束时间与时长不一致，请确认户外活动了多久。",
            )
    if duration is None:
        return OutdoorParseResult(
            valid=True, intent="outdoor_log", date=_date(text, today), needs_clarification=True,
            clarification_question="今天大约户外活动了多久？",
        )
    return OutdoorParseResult(
        valid=True, intent="outdoor_log", date=_date(text, today), start_time=start_time, end_time=end_time,
        duration_minutes=duration, location=None, activity=None,
    )
