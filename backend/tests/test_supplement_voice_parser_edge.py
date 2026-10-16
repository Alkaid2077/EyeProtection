from datetime import date

import pytest

from app.services.voice_parser import has_explicit_duration, parse_outdoor_text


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


@pytest.mark.parametrize(("text", "minutes"), [("60分钟", 60), ("70分钟", 70), ("60", 60), ("六十", 60), ("七十", 70)])
def test_short_numeric_minute_utterances_parse_without_context(text, minutes):
    result = parse_outdoor_text(text, today=date(2026, 9, 22))
    assert result.intent == "outdoor_log"
    assert result.needs_clarification is False
    assert result.duration_minutes == minutes


@pytest.mark.parametrize("text", ["0", "1441", "零分钟", "1441分钟"])
def test_numeric_duration_outside_supported_range_needs_clarification(text):
    result = parse_outdoor_text(text, today=date(2026, 9, 22))
    assert result.intent == "outdoor_log"
    assert result.needs_clarification is True
    assert result.duration_minutes is None


def test_fractional_bare_numeric_duration_needs_clarification():
    result = parse_outdoor_text("60.5", today=date(2026, 9, 22))
    assert result.intent == "outdoor_log"
    assert result.needs_clarification is True
    assert result.duration_minutes is None


def test_conflicting_minute_values_are_never_guessed():
    result = parse_outdoor_text("户外60分钟，70分钟", today=date(2026, 9, 22))
    assert result.needs_clarification is True
    assert result.duration_minutes is None
    assert "时长有冲突" in result.clarification_question


def test_conflicting_minute_and_hour_values_are_never_guessed():
    result = parse_outdoor_text("户外60分钟和2小时", today=date(2026, 9, 22))
    assert result.needs_clarification is True
    assert result.duration_minutes is None


def test_fractional_minutes_are_clarified_instead_of_truncated():
    result = parse_outdoor_text("户外60.5分钟", today=date(2026, 9, 22))
    assert result.needs_clarification is True
    assert result.duration_minutes is None


@pytest.mark.parametrize("text", ["户外1.01小时", "户外1.01个半小时"])
def test_fractional_hour_conversions_are_clarified_before_truncation(text):
    result = parse_outdoor_text(text, today=date(2026, 9, 22))
    assert result.needs_clarification is True
    assert result.duration_minutes is None


def test_hour_and_minute_components_remain_a_valid_composite_duration():
    result = parse_outdoor_text("户外1小时30分钟", today=date(2026, 9, 22))
    assert result.needs_clarification is False
    assert result.duration_minutes == 90


@pytest.mark.parametrize("text", ["户外半小时和40分钟", "户外半小时和1小时"])
def test_standalone_half_hour_is_included_in_conflict_detection(text):
    result = parse_outdoor_text(text, today=date(2026, 9, 22))
    assert result.needs_clarification is True
    assert result.duration_minutes is None


def test_half_hour_suffix_remains_a_valid_single_duration():
    result = parse_outdoor_text("户外1小时半", today=date(2026, 9, 22))
    assert result.needs_clarification is False
    assert result.duration_minutes == 90


def test_time_range_numbers_are_not_explicit_duration_claims():
    assert has_explicit_duration("今天11点到1点") is False
    assert has_explicit_duration("户外60分钟") is True


def test_date_and_clock_numbers_are_not_duration_values():
    result = parse_outdoor_text("2026年9月22日下午3点", today=date(2026, 9, 22))
    assert result.intent == "unsupported"
    assert result.duration_minutes is None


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
