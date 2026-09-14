from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta

from app.services.weather import HourlyWeather


@dataclass(frozen=True)
class RecommendationSlot:
    start: datetime
    end: datetime
    duration_minutes: int
    weather: HourlyWeather


def _is_suitable(weather: HourlyWeather) -> bool:
    return (
        10 <= weather.temperature_c < 35
        and weather.precipitation_mm <= 0.2
        and weather.precipitation_probability < 60
        and weather.uv_index <= 8
    )


def find_suitable_slots(
    hourly_weather: list[HourlyWeather],
    *,
    current_time: datetime,
    remaining_minutes: int,
) -> list[RecommendationSlot]:
    if remaining_minutes <= 0:
        return []

    slots: list[RecommendationSlot] = []
    current_hour = current_time.replace(minute=0, second=0, microsecond=0)
    earliest_start = current_hour if current_time == current_hour else current_hour + timedelta(hours=1)
    suitable_hours: list[HourlyWeather] = []

    def append_slot(hours: list[HourlyWeather]) -> None:
        if not hours or len(slots) >= 3:
            return
        available_minutes = len(hours) * 60
        duration = min(available_minutes, remaining_minutes)
        start = hours[0].time.replace(minute=0, second=0, microsecond=0)
        slots.append(
            RecommendationSlot(
                start=start,
                end=start + timedelta(minutes=duration),
                duration_minutes=duration,
                weather=hours[0],
            )
        )

    for weather in sorted(hourly_weather, key=lambda item: item.time):
        hour_start = weather.time.replace(minute=0, second=0, microsecond=0)
        if hour_start < earliest_start:
            continue
        if not _is_suitable(weather):
            append_slot(suitable_hours)
            suitable_hours = []
            continue
        if suitable_hours:
            previous_start = suitable_hours[-1].time.replace(minute=0, second=0, microsecond=0)
            if hour_start != previous_start + timedelta(hours=1):
                append_slot(suitable_hours)
                suitable_hours = []
        suitable_hours.append(weather)
    append_slot(suitable_hours)
    return slots
