from datetime import date

import pytest

from app.services.voice_parser import parse_outdoor_text


@pytest.mark.parametrize(
    ("text",),
    [
        ("今天在 公园玩了一个小时",),
        ("今天在公园玩了一个小时",),
        ("今天在小区楼下的公园玩了一个小时",),
    ],
)
def test_voice_ignores_location_and_extracts_duration(text):
    result = parse_outdoor_text(text, today=date(2026, 9, 22))
    assert result.location is None
    assert result.duration_minutes == 60


def test_duration_alone_is_a_successful_voice_record():
    result = parse_outdoor_text("60分钟", today=date(2026, 9, 22))
    assert result.intent == "outdoor_log"
    assert result.needs_clarification is False
    assert result.duration_minutes == 60


def test_unrecognized_place_words_do_not_block_duration():
    result = parse_outdoor_text("草地20分钟", today=date(2026, 9, 22))
    assert result.intent == "outdoor_log"
    assert result.needs_clarification is False
    assert result.duration_minutes == 20
    assert result.location is None
    assert result.activity is None


def test_time_range_without_outdoor_signal_needs_clarification():
    result = parse_outdoor_text("今天11点到1点", today=date(2026, 9, 22))
    assert result.intent == "outdoor_log"
    assert result.needs_clarification is True
    assert result.duration_minutes is None


def test_single_time_without_outdoor_signal_remains_unsupported():
    result = parse_outdoor_text("下午3点", today=date(2026, 9, 22))
    assert result.intent == "unsupported"
    assert result.needs_clarification is False
