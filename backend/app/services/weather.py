from __future__ import annotations

import json
from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import date, datetime, timedelta

import httpx
from sqlalchemy import Integer, String, cast, delete, insert, select, update
from sqlalchemy.exc import IntegrityError

from app.core.config import Settings, get_settings
from app.core.timeutil import shanghai_today
from app.models.entities import WeatherCache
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


class AmapWeatherProvider(WeatherProvider):
    """High德 Web 服务天气 provider.

    高德天气接口要求 adcode；只有经纬度时先调用逆地理编码。高德
    extensions=all 返回按日预报，因此这里扩展为小时槽供推荐引擎使用；
    高德接口不提供 UV 与降水概率，相关字段采用保守的天气现象映射。

    缓存与每日配额计数均落库（weather_cache 表），云托管多实例/重启后
    共享同一份状态，避免每个实例各自重复调用高德。每次缓存读写都开短
    会话，绝不在 await 之间持有数据库会话。
    """

    def __init__(self, settings: Settings, session_factory=None):
        self.settings = settings
        if session_factory is None:
            # Lazy import keeps the provider usable in unit tests that inject
            # an in-memory session factory and avoids import cycles at startup.
            from app.db.session import SessionLocal

            session_factory = SessionLocal
        self._session_factory = session_factory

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

    # -- persistent cache helpers (short sessions only) -------------------

    def _read_cache(self, key: str):
        with self._session_factory() as session:
            row = session.execute(select(WeatherCache).where(WeatherCache.cache_key == key)).scalar_one_or_none()
            if row is None or row.expires_at <= datetime.now():
                return None
            try:
                return json.loads(row.payload)
            except (ValueError, TypeError):
                return None

    def _write_cache(self, key: str, payload_obj, ttl_seconds: int) -> None:
        serialized = json.dumps(payload_obj, ensure_ascii=False)
        expires_at = datetime.now() + timedelta(seconds=ttl_seconds)
        with self._session_factory() as session:
            # Opportunistic lightweight cleanup so the table does not grow
            # without bound. Weather writes are low volume, so this is cheap.
            session.execute(delete(WeatherCache).where(WeatherCache.expires_at < datetime.now()))
            row = session.get(WeatherCache, key)
            if row is None:
                try:
                    session.add(WeatherCache(cache_key=key, payload=serialized, expires_at=expires_at))
                    session.commit()
                    return
                except IntegrityError:
                    # Two instances inserted the same new key concurrently.
                    # Roll back and fall through to updating the existing row
                    # instead of surfacing a failure to the recommendation flow.
                    session.rollback()
            row = session.get(WeatherCache, key)
            if row is None:
                return
            row.payload = serialized
            row.expires_at = expires_at
            session.commit()

    def _reserve_daily_slot(self) -> None:
        """Atomically consume one of today's upstream calls.

        Every Amap HTTP call goes through ``_get_json`` and therefore through
        this single counting point. The counter lives in weather_cache under
        ``count:{date}`` and rolls over naturally each day. Increment only
        succeeds while still under the limit; a missing row is inserted (the
        first request of the day) and a duplicate insert means the cap is hit.
        """
        key = f"count:{shanghai_today().isoformat()}"
        limit = self.settings.weather_daily_request_limit
        with self._session_factory() as session:
            increment = cast(cast(WeatherCache.payload, Integer) + 1, String)
            result = session.execute(
                update(WeatherCache)
                .where(WeatherCache.cache_key == key, cast(WeatherCache.payload, Integer) < limit)
                .values(payload=increment)
            )
            if result.rowcount == 1:
                session.commit()
                return
            try:
                session.execute(
                    insert(WeatherCache).values(
                        cache_key=key,
                        payload="1",
                        expires_at=datetime.now() + timedelta(days=2),
                    )
                )
                session.commit()
                return
            except IntegrityError:
                session.rollback()
                raise WeatherProviderError("天气服务调用次数达到今日保护上限") from None

    async def _get_json(self, url: str, params: dict[str, str]) -> dict:
        if not self._api_key():
            raise WeatherProviderError("高德天气服务尚未配置")
        self._reserve_daily_slot()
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

    # -- location / regeo -------------------------------------------------

    async def _resolve_location(self, location: dict | None) -> tuple[str, str | None]:
        """Return ``(adcode, label)`` using at most one reverse-geocode call.

        Coordinates are rounded to a coarse grid so that small frontend
        location drift reuses the cache instead of triggering a fresh regeo.
        The same cached ``(adcode, label)`` serves both ``_resolve_adcode`` and
        ``get_location_label``, guaranteeing a cold request issues exactly one
        regeo (not two).
        """
        if not location:
            raise WeatherProviderError("需要定位才能获取本地天气")
        supplied = location.get("adcode")
        if supplied:
            return str(supplied), None
        latitude, longitude = location.get("latitude"), location.get("longitude")
        if latitude is None or longitude is None:
            raise WeatherProviderError("定位信息不完整")
        grid = float(self.settings.weather_coord_grid_degrees)
        grid_lat = round(float(latitude) / grid) * grid
        grid_lng = round(float(longitude) / grid) * grid
        cache_key = f"loc:{grid_lat:.4f}:{grid_lng:.4f}"
        cached = self._read_cache(cache_key)
        if cached is not None and cached.get("adcode"):
            return str(cached["adcode"]), cached.get("label")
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
        label = self._location_label(component) if isinstance(component, dict) else None
        self._write_cache(
            cache_key,
            {"adcode": str(adcode), "label": label},
            self.settings.weather_adcode_cache_ttl_seconds,
        )
        return str(adcode), label

    async def _resolve_adcode(self, location: dict | None) -> str:
        adcode, _ = await self._resolve_location(location)
        return adcode

    async def get_location_label(self, location: dict | None) -> str | None:
        """Resolve a city-and-district label, keeping coordinates transient."""
        if not location:
            return None
        supplied = location.get("adcode")
        if supplied:
            # An adcode alone does not carry a display name and should not be
            # turned into a potentially misleading numeric label.
            return None
        _, label = await self._resolve_location(location)
        return label

    # -- weather forecast -------------------------------------------------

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
        # Cache the whole extensions=all package (today + 3 days) by adcode,
        # without baking the date into the key, so it is shared across calls.
        cache_key = f"forecast:{adcode}"
        cached = self._read_cache(cache_key)
        if cached is not None:
            return cached
        payload = await self._get_json(
            self.settings.weather_api_base_url,
            {"key": self._api_key(), "city": adcode, "extensions": "all", "output": "JSON"},
        )
        self._write_cache(cache_key, payload, self.settings.weather_cache_ttl_seconds)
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
