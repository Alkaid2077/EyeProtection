import asyncio
from datetime import datetime

from pydantic import SecretStr

from app.core.config import Settings
from app.services import weather


def _settings(**kwargs):
    values = {
        "weather_api_key": SecretStr("test-key"),
        "weather_cache_ttl_seconds": 3600,
        "weather_daily_request_limit": 10,
    }
    values.update(kwargs)
    return Settings(**values)


def _clear_cache():
    weather._AmapCache.weather.clear()
    weather._AmapCache.adcodes.clear()
    weather._AmapCache.labels.clear()
    weather._AmapCache.request_count.clear()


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


def test_amap_resolves_adcode_and_expands_daily_forecast(monkeypatch):
    _clear_cache()
    _Client.calls = []
    monkeypatch.setattr(weather.httpx, "AsyncClient", _Client)
    provider = weather.AmapWeatherProvider(_settings())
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


def test_amap_cache_avoids_repeated_quota_calls(monkeypatch):
    _clear_cache()
    _Client.calls = []
    monkeypatch.setattr(weather.httpx, "AsyncClient", _Client)
    provider = weather.AmapWeatherProvider(_settings())
    location = {"adcode": "110105"}
    start = datetime(2026, 9, 17, 15)
    asyncio.run(provider.get_hourly_weather(location, start=start))
    asyncio.run(provider.get_hourly_weather(location, start=start))
    assert len(_Client.calls) == 1


def test_amap_daily_temperature_range_reuses_forecast_cache(monkeypatch):
    _clear_cache()
    _Client.calls = []
    monkeypatch.setattr(weather.httpx, "AsyncClient", _Client)
    provider = weather.AmapWeatherProvider(_settings())
    location = {"latitude": 39.9, "longitude": 116.4}
    start = datetime(2026, 9, 17, 20)

    asyncio.run(provider.get_hourly_weather(location, start=start))
    temperature_range = asyncio.run(
        provider.get_daily_temperature_range(location, target_date=start.date())
    )

    assert temperature_range == (20.0, 30.0)
    assert len(_Client.calls) == 2


def test_amap_location_label_uses_province_for_municipality(monkeypatch):
    _clear_cache()
    _Client.calls = []
    monkeypatch.setattr(weather.httpx, "AsyncClient", _Client)
    provider = weather.AmapWeatherProvider(_settings())
    label = asyncio.run(provider.get_location_label({"latitude": 39.9, "longitude": 116.4}))
    assert label == "北京市 朝阳区"


def test_amap_missing_key_fails_closed():
    _clear_cache()
    provider = weather.AmapWeatherProvider(_settings(weather_api_key=None))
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
