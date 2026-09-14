from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import datetime, timedelta

from app.core.config import Settings, get_settings


class WeatherProviderError(RuntimeError):
    """Weather data is unavailable; outdoor logging must continue to work."""


@dataclass(frozen=True)
class HourlyWeather:
    time: datetime
    temperature_c: float
    precipitation_mm: float
    precipitation_probability: int
    uv_index: float
    condition: str


class WeatherProvider(ABC):
    @abstractmethod
    async def get_hourly_weather(self, location: dict | None, *, start: datetime, hours: int = 12) -> list[HourlyWeather]:
        raise NotImplementedError


class FakeWeatherProvider(WeatherProvider):
    async def get_hourly_weather(self, location: dict | None, *, start: datetime, hours: int = 12) -> list[HourlyWeather]:
        return [
            HourlyWeather(
                time=start.replace(minute=0, second=0, microsecond=0) + timedelta(hours=offset),
                temperature_c=24.0,
                precipitation_mm=0.0,
                precipitation_probability=5,
                uv_index=3.0,
                condition="晴",
            )
            for offset in range(max(1, hours))
        ]


class ConfiguredWeatherProvider(WeatherProvider):
    def __init__(self, settings: Settings):
        self.settings = settings

    async def get_hourly_weather(self, location: dict | None, *, start: datetime, hours: int = 12) -> list[HourlyWeather]:
        raise WeatherProviderError("天气服务尚未配置")


def get_weather_provider(name: str) -> WeatherProvider:
    if name == "fake":
        return FakeWeatherProvider()
    if name == "configured":
        return ConfiguredWeatherProvider(get_settings())
    raise WeatherProviderError(f"未配置天气 provider: {name}")
