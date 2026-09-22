from datetime import date, datetime, timedelta

from app.services.recommendation import find_suitable_slots
from app.services.weather import HourlyWeather, WeatherProviderError


def _weather(start: datetime, *, temperature=24, rain=0, rain_probability=0, uv=3):
    return HourlyWeather(start, temperature, rain, rain_probability, uv, "晴")


def _profile(client, headers, nickname="小星星"):
    return client.post("/profiles", headers=headers, json={"nickname": nickname, "birth_year": 2018}).json()


def test_recommendation_filters_rain_and_high_heat():
    start = datetime(2026, 9, 14, 15)
    weather = [_weather(start, rain=2), _weather(start + timedelta(hours=1), temperature=36), _weather(start + timedelta(hours=2))]
    slots = find_suitable_slots(weather, current_time=start, remaining_minutes=80)
    assert [(slot.start.hour, slot.duration_minutes) for slot in slots] == [(17, 60)]


def test_recommendation_uses_future_contiguous_hours_for_remaining_goal():
    start = datetime(2026, 9, 14, 15, 15)
    weather = [_weather(start.replace(minute=0) + timedelta(hours=i)) for i in range(4)]
    slots = find_suitable_slots(weather, current_time=start, remaining_minutes=120)
    assert [(slot.start.hour, slot.end.hour, slot.duration_minutes) for slot in slots] == [(16, 18, 120)]


def test_recommendation_returns_no_slot_when_all_weather_is_bad():
    start = datetime(2026, 9, 14, 15)
    weather = [_weather(start + timedelta(hours=i), rain=1) for i in range(4)]
    assert find_suitable_slots(weather, current_time=start, remaining_minutes=30) == []


def test_weather_endpoint_normal_weather_and_remaining_goal(client, auth):
    headers = auth()
    profile = _profile(client, headers)
    response = client.get(
        "/weather/recommendation",
        headers=headers,
        params={"profile_id": profile["id"], "current_time": "2026-09-14T15:15:00+08:00", "latitude": 1.3, "longitude": 103.8},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["remaining_minutes"] == 120
    assert body["location_available"] is True
    assert body["weather_available"] is True
    assert body["recommended_slots"][0]["duration_minutes"] == 120


def test_weather_endpoint_supports_no_location_permission(client, auth):
    headers = auth()
    profile = _profile(client, headers)
    body = client.get(
        "/weather/recommendation",
        headers=headers,
        params={"profile_id": profile["id"], "current_time": "2026-09-14T15:00:00+08:00"},
    ).json()
    assert body["location_available"] is False
    assert body["location_label"] is None
    assert body["daily_low_temperature_c"] == 20
    assert body["daily_high_temperature_c"] == 26
    assert "未开启定位" in body["message"]


def test_weather_timeout_degrades_without_affecting_outdoor_logs(client, auth, monkeypatch):
    from app.api import routes

    class TimeoutProvider:
        async def get_hourly_weather(self, location, *, start, hours=12):
            raise WeatherProviderError("timeout")

    monkeypatch.setattr(routes, "get_weather_provider", lambda name: TimeoutProvider())
    headers = auth()
    profile = _profile(client, headers)
    weather = client.get(
        "/weather/recommendation",
        headers=headers,
        params={"profile_id": profile["id"], "current_time": "2026-09-14T15:00:00+08:00"},
    )
    assert weather.status_code == 200
    assert weather.json()["weather_available"] is False
    assert "天气建议暂时不可用" in weather.json()["message"]
    saved = client.post(
        "/outdoor-logs",
        headers=headers,
        json={"profile_id": profile["id"], "date": date(2026, 9, 14).isoformat(), "duration_minutes": 30},
    )
    assert saved.status_code == 201


def test_unexpected_weather_provider_failure_also_degrades(client, auth, monkeypatch):
    from app.api import routes

    class BrokenProvider:
        async def get_hourly_weather(self, location, *, start, hours=12):
            raise RuntimeError("provider bug")

    monkeypatch.setattr(routes, "get_weather_provider", lambda name: BrokenProvider())
    headers = auth()
    profile = _profile(client, headers)
    response = client.get("/weather/recommendation", headers=headers, params={"profile_id": profile["id"]})
    assert response.status_code == 200
    assert response.json()["weather_available"] is False
    assert response.json()["message"] == "天气建议暂时不可用，户外记录仍可正常使用。"


def test_weather_endpoint_returns_no_candidate_for_rain(client, auth, monkeypatch):
    from app.api import routes

    class RainProvider:
        async def get_hourly_weather(self, location, *, start, hours=12):
            return [_weather(start.replace(minute=0) + timedelta(hours=i), rain=2) for i in range(hours)]

    monkeypatch.setattr(routes, "get_weather_provider", lambda name: RainProvider())
    headers = auth()
    profile = _profile(client, headers)
    response = client.get(
        "/weather/recommendation",
        headers=headers,
        params={"profile_id": profile["id"], "current_time": "2026-09-14T15:00:00+08:00"},
    )
    assert response.status_code == 200
    assert response.json()["weather_available"] is True
    assert response.json()["recommended_slots"] == []
    assert "没有合适" in response.json()["message"]


def test_weather_profile_isolation_and_completed_goal(client, auth):
    owner_headers = auth("owner")
    other_headers = auth("other")
    profile = _profile(client, owner_headers)
    assert client.get("/weather/recommendation", headers=other_headers, params={"profile_id": profile["id"]}).status_code == 404
    for _ in range(2):
        assert client.post(
            "/outdoor-logs",
            headers=owner_headers,
            json={"profile_id": profile["id"], "date": date.today().isoformat(), "duration_minutes": 60},
        ).status_code == 201
    body = client.get("/weather/recommendation", headers=owner_headers, params={"profile_id": profile["id"]}).json()
    assert body["remaining_minutes"] == 0
    assert body["checkin_earned"] is True
    assert body["recommended_slots"] == []
    assert "目标已完成" in body["message"]
