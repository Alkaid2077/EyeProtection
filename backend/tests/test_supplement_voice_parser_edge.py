from datetime import date

import pytest

from app.services.voice_parser import parse_outdoor_text


@pytest.mark.parametrize(
    ("text", "expected_location"),
    [
        ("今天在 公园玩了一个小时", "公园"),
        ("今天在公园玩了一个小时", "公园"),
        ("今天在小区楼下的公园玩了一个小时", "小区楼下的公园"),
    ],
)
def test_location_spacing_and_composite_names(text, expected_location):
    result = parse_outdoor_text(text, today=date(2026, 9, 22))
    assert result.location == expected_location
    assert result.duration_minutes == 60


def test_time_range_without_outdoor_signal_needs_clarification():
    result = parse_outdoor_text("今天11点到1点", today=date(2026, 9, 22))
    assert result.intent == "outdoor_log"
    assert result.needs_clarification is True
    assert result.duration_minutes is None


def test_single_time_without_outdoor_signal_remains_unsupported():
    result = parse_outdoor_text("下午3点", today=date(2026, 9, 22))
    assert result.intent == "unsupported"
    assert result.needs_clarification is False
