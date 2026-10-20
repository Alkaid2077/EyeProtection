import asyncio
from datetime import datetime

import pytest
from pydantic import SecretStr
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import Settings
from app.db.base import Base
from app.models.entities import WeatherCache
from app.services import weather


def _settings(**kwargs):
    values = {
        "weather_api_key": SecretStr("test-key"),
        "weather_cache_ttl_seconds": 3600,
        "weather_daily_request_limit": 10,
    }
    values.update(kwargs)
    return Settings(**values)


@pytest.fixture
def weather_session():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    TestingSession = sessionmaker(bind=engine, expire_on_commit=False)
    Base.metadata.create_all(engine)
    return TestingSession


def _clear(session_factory):
    with session_factory() as session:
        session.query(WeatherCache).delete()
        session.commit()


class _Response:
    def __init__(self, payload):
        self.payload = payload

    def raise_for_status(self):
        return None

    def json(self):
        return self.payload


class _Client:
    calls = []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return None

    async def get(self, url, params):
        self.calls.append((url, params))
        if url.endswith("/regeo"):
            return _Response({"status": "1", "regeocode": {"addressComponent": {"adcode": "110105", "province": "北京市", "city": [], "district": "朝阳区"}}})
        return _Response(
            {
                "status": "1",
                "forecasts": [{
                    "casts": [
                        {
                            "date": "2026-09-17",
                            "dayweather": "晴",
                            "nightweather": "多云",
                            "daytemp": "30",
                            "nighttemp": "20",
                        }
                    ]
                }],
            }
        )

    def __init__(self, **kwargs):
        return None


def test_amap_resolves_adcode_and_expands_daily_forecast(monkeypatch, weather_session):
    _clear(weather_session)
    _Client.calls = []
    monkeypatch.setattr(weather.httpx, "AsyncClient", _Client)
    provider = weather.AmapWeatherProvider(_settings(), session_factory=weather_session)
    result = asyncio.run(
        provider.get_hourly_weather(
            {"latitude": 39.9, "longitude": 116.4},
            start=datetime(2026, 9, 17, 15, 20),
            hours=2,
        )
    )
    assert len(result) == 2
    assert result[0].condition == "晴"
    assert result[0].temperature_c == 30
    assert result[0].uv_index == 6
    assert _Client.calls[0][1]["location"] == "116.400000,39.900000"
    assert _Client.calls[1][1] == {"key": "test-key", "city": "110105", "extensions": "all", "output": "JSON"}


def test_amap_cache_avoids_repeated_quota_calls(monkeypatch, weather_session):
    _clear(weather_session)
    _Client.calls = []
    monkeypatch.setattr(weather.httpx, "AsyncClient", _Client)
    provider = weather.AmapWeatherProvider(_settings(), session_factory=weather_session)
    location = {"adcode": "110105"}
    start = datetime(2026, 9, 17, 15)
    asyncio.run(provider.get_hourly_weather(location, start=start))
    asyncio.run(provider.get_hourly_weather(location, start=start))
    assert len(_Client.calls) == 1


def test_amap_daily_temperature_range_reuses_forecast_cache(monkeypatch, weather_session):
    _clear(weather_session)
    _Client.calls = []
    monkeypatch.setattr(weather.httpx, "AsyncClient", _Client)
    provider = weather.AmapWeatherProvider(_settings(), session_factory=weather_session)
    location = {"latitude": 39.9, "longitude": 116.4}
    start = datetime(2026, 9, 17, 20)

    asyncio.run(provider.get_hourly_weather(location, start=start))
    temperature_range = asyncio.run(
        provider.get_daily_temperature_range(location, target_date=start.date())
    )

    assert temperature_range == (20.0, 30.0)
    assert len(_Client.calls) == 2


def test_amap_location_label_uses_province_for_municipality(monkeypatch, weather_session):
    _clear(weather_session)
    _Client.calls = []
    monkeypatch.setattr(weather.httpx, "AsyncClient", _Client)
    provider = weather.AmapWeatherProvider(_settings(), session_factory=weather_session)
    label = asyncio.run(provider.get_location_label({"latitude": 39.9, "longitude": 116.4}))
    assert label == "北京市 朝阳区"


def test_amap_missing_key_fails_closed(weather_session):
    _clear(weather_session)
    provider = weather.AmapWeatherProvider(_settings(weather_api_key=None), session_factory=weather_session)
    try:
        asyncio.run(provider.get_hourly_weather({"adcode": "110105"}, start=datetime.now()))
    except weather.WeatherProviderError as exc:
        assert "尚未配置" in str(exc)
    else:
        raise AssertionError("missing key should fail closed")


def test_amap_location_label_handles_municipality_without_city():
    assert weather.AmapWeatherProvider._location_label({"province": "北京市", "city": [], "district": "朝阳区"}) == "北京市 朝阳区"
    assert weather.AmapWeatherProvider._location_label({"province": "浙江省", "city": "杭州市", "district": "西湖区"}) == "杭州市 西湖区"
    assert weather.AmapWeatherProvider._location_label({"province": "", "city": []}) is None


# -- new counting / cache-behaviour assertions --------------------------


def test_cold_label_then_hourly_issues_single_regeo(monkeypatch, weather_session):
    """A cold request must issue exactly one regeo, never two."""
    _clear(weather_session)
    _Client.calls = []
    monkeypatch.setattr(weather.httpx, "AsyncClient", _Client)
    provider = weather.AmapWeatherProvider(_settings(), session_factory=weather_session)
    location = {"latitude": 39.9, "longitude": 116.4}

    label = asyncio.run(provider.get_location_label(location))
    assert label == "北京市 朝阳区"
    result = asyncio.run(provider.get_hourly_weather(location, start=datetime(2026, 9, 17, 15), hours=2))

    assert len(result) == 2
    assert len(_Client.calls) == 2
    assert _Client.calls[0][0].endswith("/regeo")
    assert _Client.calls[1][0].endswith("/weatherInfo")


def test_nearby_drift_reuses_location_and_forecast_cache(monkeypatch, weather_session):
    """Small coordinate drift (same grid cell) must add no new upstream calls."""
    _clear(weather_session)
    _Client.calls = []
    monkeypatch.setattr(weather.httpx, "AsyncClient", _Client)
    provider = weather.AmapWeatherProvider(_settings(), session_factory=weather_session)

    asyncio.run(provider.get_hourly_weather({"latitude": 39.9, "longitude": 116.4}, start=datetime(2026, 9, 17, 15), hours=2))
    assert len(_Client.calls) == 2  # cold: one regeo + one weather

    asyncio.run(provider.get_hourly_weather({"latitude": 39.903, "longitude": 116.403}, start=datetime(2026, 9, 17, 15), hours=2))
    assert len(_Client.calls) == 2  # grid hit + forecast-by-adcode hit: zero new HTTP


def test_daily_request_limit_raises_after_quota(monkeypatch, weather_session):
    _clear(weather_session)
    _Client.calls = []
    monkeypatch.setattr(weather.httpx, "AsyncClient", _Client)
    provider = weather.AmapWeatherProvider(_settings(weather_daily_request_limit=2), session_factory=weather_session)
    start = datetime(2026, 9, 17, 15)

    asyncio.run(provider.get_hourly_weather({"adcode": "110105"}, start=start, hours=1))
    asyncio.run(provider.get_hourly_weather({"adcode": "110106"}, start=start, hours=1))
    with pytest.raises(weather.WeatherProviderError) as exc:
        asyncio.run(provider.get_hourly_weather({"adcode": "110107"}, start=start, hours=1))
    assert "今日保护上限" in str(exc.value)


def test_forecast_cache_expires_and_refetches(monkeypatch, weather_session):
    _clear(weather_session)
    _Client.calls = []
    monkeypatch.setattr(weather.httpx, "AsyncClient", _Client)
    provider = weather.AmapWeatherProvider(_settings(weather_cache_ttl_seconds=1), session_factory=weather_session)
    location = {"adcode": "110105"}
    start = datetime(2026, 9, 17, 15)

    asyncio.run(provider.get_hourly_weather(location, start=start, hours=1))
    assert len(_Client.calls) == 1

    with weather_session() as session:
        row = session.get(WeatherCache, "forecast:110105")
        row.expires_at = datetime(2020, 1, 1)
        session.commit()

    asyncio.run(provider.get_hourly_weather(location, start=start, hours=1))
    assert len(_Client.calls) == 2


def test_write_cleans_up_expired_rows(monkeypatch, weather_session):
    """Every write opportunistically deletes already-expired cache rows."""
    _clear(weather_session)
    _Client.calls = []
    monkeypatch.setattr(weather.httpx, "AsyncClient", _Client)
    provider = weather.AmapWeatherProvider(_settings(), session_factory=weather_session)
    start = datetime(2026, 9, 17, 15)

    asyncio.run(provider.get_hourly_weather({"adcode": "110105"}, start=start, hours=1))
    with weather_session() as session:
        stale = session.get(WeatherCache, "forecast:110105")
        assert stale is not None
        stale.expires_at = datetime(2020, 1, 1)  # force it to look expired
        session.commit()

    # A write for a different key should sweep the expired row.
    asyncio.run(provider.get_hourly_weather({"adcode": "110106"}, start=start, hours=1))
    with weather_session() as session:
        assert session.get(WeatherCache, "forecast:110105") is None
        assert session.get(WeatherCache, "forecast:110106") is not None
