from __future__ import annotations

import time
from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import date, datetime, timedelta

import httpx

from app.core.config import Settings, get_settings
from app.services.http_transport import outbound_ssl_context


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

    async def get_location_label(self, location: dict | None) -> str | None:
        """Return a coarse, human-readable city label when one is available.

        Providers may not support reverse geocoding (the development fake
        provider intentionally does not).  The label is display-only and is
        never required for weather recommendations.
        """
        return None

    async def get_daily_temperature_range(
        self,
        location: dict | None,
        *,
        target_date: date,
    ) -> tuple[float, float] | None:
        """Return the provider's forecast low/high for one calendar day."""
        return None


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

    async def get_daily_temperature_range(
        self,
        location: dict | None,
        *,
        target_date: date,
    ) -> tuple[float, float]:
        return 20.0, 26.0


@dataclass
class _CacheEntry:
    expires_at: float
    value: dict


class _AmapCache:
    """Small process-local cache. Production multi-instance deployments should use Redis."""

    weather: dict[str, _CacheEntry] = {}
    adcodes: dict[str, tuple[float, str]] = {}
    labels: dict[str, tuple[float, str | None]] = {}
    request_count: dict[str, int] = {}

    @classmethod
    def today_key(cls) -> str:
        return date.today().isoformat()

    @classmethod
    def can_request(cls, settings: Settings) -> bool:
        key = cls.today_key()
        return cls.request_count.get(key, 0) < settings.weather_daily_request_limit

    @classmethod
    def count_request(cls) -> None:
        key = cls.today_key()
        cls.request_count[key] = cls.request_count.get(key, 0) + 1
        for old_key in list(cls.request_count):
            if old_key != key:
                del cls.request_count[old_key]


class AmapWeatherProvider(WeatherProvider):
    """High德 Web 服务天气 provider.

    高德天气接口要求 adcode；只有经纬度时先调用逆地理编码。高德
    extensions=all 返回按日预报，因此这里扩展为小时槽供推荐引擎使用；
    高德接口不提供 UV 与降水概率，相关字段采用保守的天气现象映射。
    """

    def __init__(self, settings: Settings):
        self.settings = settings

    def _api_key(self) -> str:
        return self.settings.weather_api_key.get_secret_value() if self.settings.weather_api_key else ""

    @staticmethod
    def _location_label(address_component: dict) -> str | None:
        """Choose a city label from Amap's reverse-geocode components.

        Amap returns ``city=[]`` for Beijing, Shanghai, Tianjin and Chongqing.
        Falling back to ``province`` handles those municipalities while using
        the city field for ordinary provinces. The response stops at district
        level and never includes streets, addresses, or exact coordinates.
        """
        province = address_component.get("province")
        city = address_component.get("city")
        district = address_component.get("district")
        province_text = province.strip() if isinstance(province, str) else ""
        city_text = city.strip() if isinstance(city, str) else ""
        district_text = district.strip() if isinstance(district, str) else ""
        region = city_text or province_text
        return " ".join(part for part in (region, district_text) if part) or None

    async def _get_json(self, url: str, params: dict[str, str]) -> dict:
        if not self._api_key():
            raise WeatherProviderError("高德天气服务尚未配置")
        if not _AmapCache.can_request(self.settings):
            raise WeatherProviderError("天气服务调用次数达到今日保护上限")
        _AmapCache.count_request()
        try:
            async with httpx.AsyncClient(
                timeout=self.settings.weather_timeout_seconds,
                verify=outbound_ssl_context(),
            ) as client:
                response = await client.get(url, params=params)
                response.raise_for_status()
                payload = response.json()
        except (httpx.HTTPError, ValueError, TypeError) as exc:
            raise WeatherProviderError("天气服务暂不可用") from exc
        if not isinstance(payload, dict) or payload.get("status") != "1":
            raise WeatherProviderError("天气服务返回异常")
        return payload

    async def _resolve_adcode(self, location: dict | None) -> str:
        if not location:
            raise WeatherProviderError("需要定位才能获取本地天气")
        supplied = location.get("adcode")
        if supplied:
            return str(supplied)
        latitude, longitude = location.get("latitude"), location.get("longitude")
        if latitude is None or longitude is None:
            raise WeatherProviderError("定位信息不完整")
        cache_key = f"{float(latitude):.4f},{float(longitude):.4f}"
        cached = _AmapCache.adcodes.get(cache_key)
        now = time.monotonic()
        if cached and cached[0] > now:
            return cached[1]
        payload = await self._get_json(
            self.settings.weather_geocode_base_url,
            {
                "key": self._api_key(),
                "location": f"{float(longitude):.6f},{float(latitude):.6f}",
                "extensions": "base",
                "output": "JSON",
            },
        )
        component = (payload.get("regeocode") or {}).get("addressComponent") or {}
        adcode = component.get("adcode")
        if not adcode:
            raise WeatherProviderError("无法从定位解析城市")
        _AmapCache.adcodes[cache_key] = (now + self.settings.weather_adcode_cache_ttl_seconds, str(adcode))
        return str(adcode)

    async def get_location_label(self, location: dict | None) -> str | None:
        """Resolve a city-and-district label, keeping coordinates transient."""
        if not location:
            return None
        supplied = location.get("adcode")
        if supplied:
            # An adcode alone does not carry a display name and should not be
            # turned into a potentially misleading numeric label.
            return None
        latitude, longitude = location.get("latitude"), location.get("longitude")
        if latitude is None or longitude is None:
            return None
        cache_key = f"{float(latitude):.4f},{float(longitude):.4f}"
        label_cache = getattr(_AmapCache, "labels", {})
        _AmapCache.labels = label_cache
        cached = label_cache.get(cache_key)
        now = time.monotonic()
        if cached and cached[0] > now:
            return cached[1]
        if not self._api_key():
            raise WeatherProviderError("高德天气服务尚未配置")
        if not _AmapCache.can_request(self.settings):
            raise WeatherProviderError("天气服务调用次数达到今日保护上限")
        _AmapCache.count_request()
        try:
            async with httpx.AsyncClient(
                timeout=self.settings.weather_timeout_seconds,
                verify=outbound_ssl_context(),
            ) as client:
                response = await client.get(
                    self.settings.weather_geocode_base_url,
                    params={
                        "key": self._api_key(),
                        "location": f"{float(longitude):.6f},{float(latitude):.6f}",
                        "extensions": "base",
                        "output": "JSON",
                    },
                )
                response.raise_for_status()
                payload = response.json()
        except (httpx.HTTPError, ValueError, TypeError) as exc:
            raise WeatherProviderError("天气服务暂不可用") from exc
        if not isinstance(payload, dict) or payload.get("status") != "1":
            raise WeatherProviderError("天气服务返回异常")
        component = (payload.get("regeocode") or {}).get("addressComponent") or {}
        label = self._location_label(component) if isinstance(component, dict) else None
        if isinstance(component, dict) and component.get("adcode"):
            _AmapCache.adcodes[cache_key] = (
                now + self.settings.weather_adcode_cache_ttl_seconds,
                str(component["adcode"]),
            )
        label_cache[cache_key] = (now + self.settings.weather_adcode_cache_ttl_seconds, label)
        return label

    @staticmethod
    def _number(value: object, default: float = 0.0) -> float:
        if not isinstance(value, int | float | str):
            return default
        try:
            return float(value)
        except (TypeError, ValueError):
            return default

    @staticmethod
    def _rain_values(condition: str) -> tuple[float, int]:
        lowered = condition.lower()
        if any(word in condition for word in ("雨", "雪", "雷", "冰雹")) or any(word in lowered for word in ("rain", "snow", "storm")):
            return 1.0, 100
        return 0.0, 0

    def _expand_forecast(self, payload: dict, *, start: datetime, hours: int) -> list[HourlyWeather]:
        forecasts = payload.get("forecasts") or []
        forecast = forecasts[0] if isinstance(forecasts, list) and forecasts else (payload.get("forecast") or {})
        casts = (forecast.get("casts") or []) if isinstance(forecast, dict) else []
        by_date = {str(item.get("date")): item for item in casts if isinstance(item, dict) and item.get("date")}
        first = start.replace(minute=0, second=0, microsecond=0)
        result: list[HourlyWeather] = []
        for offset in range(max(1, hours)):
            moment = first + timedelta(hours=offset)
            cast = by_date.get(moment.date().isoformat())
            if cast is None and casts:
                cast = casts[min(offset // 24, len(casts) - 1)]
            cast = cast or {}
            is_daytime = 8 <= moment.hour < 18
            condition = str((cast.get("dayweather") if is_daytime else cast.get("nightweather")) or "未知天气")
            day_temp = self._number(cast.get("daytemp"))
            night_temp = self._number(cast.get("nighttemp"), day_temp)
            temperature = day_temp if is_daytime else night_temp
            rain, probability = self._rain_values(condition)
            # Amap forecasts do not include UV. Treat the strongest midday
            # hours conservatively so they are not presented as preferred.
            uv_index = 9.0 if 11 <= moment.hour < 15 else (6.0 if is_daytime else 0.0)
            result.append(HourlyWeather(moment, temperature, rain, probability, uv_index, condition))
        return result

    async def _forecast_payload(self, location: dict | None, target_date: date) -> dict:
        adcode = await self._resolve_adcode(location)
        key = f"{adcode}:{target_date.isoformat()}"
        cached = _AmapCache.weather.get(key)
        now = time.monotonic()
        if cached and cached.expires_at > now:
            return cached.value
        payload = await self._get_json(
            self.settings.weather_api_base_url,
            {"key": self._api_key(), "city": adcode, "extensions": "all", "output": "JSON"},
        )
        _AmapCache.weather[key] = _CacheEntry(now + self.settings.weather_cache_ttl_seconds, payload)
        return payload

    async def get_daily_temperature_range(
        self,
        location: dict | None,
        *,
        target_date: date,
    ) -> tuple[float, float] | None:
        payload = await self._forecast_payload(location, target_date)
        forecasts = payload.get("forecasts") or []
        forecast = forecasts[0] if isinstance(forecasts, list) and forecasts else {}
        casts = (forecast.get("casts") or []) if isinstance(forecast, dict) else []
        cast = next(
            (item for item in casts if isinstance(item, dict) and str(item.get("date")) == target_date.isoformat()),
            None,
        )
        if not cast:
            return None
        day_temperature = self._number(cast.get("daytemp"), float("nan"))
        night_temperature = self._number(cast.get("nighttemp"), float("nan"))
        if day_temperature != day_temperature or night_temperature != night_temperature:
            return None
        return min(day_temperature, night_temperature), max(day_temperature, night_temperature)

    async def get_hourly_weather(self, location: dict | None, *, start: datetime, hours: int = 12) -> list[HourlyWeather]:
        payload = await self._forecast_payload(location, start.date())
        return self._expand_forecast(payload, start=start, hours=hours)


def get_weather_provider(name: str) -> WeatherProvider:
    if name == "fake":
        return FakeWeatherProvider()
    if name in {"amap", "configured"}:
        return AmapWeatherProvider(get_settings())
    raise WeatherProviderError(f"未配置天气 provider: {name}")
