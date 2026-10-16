from app.core.config import get_settings


def _profile(client, headers):
    return client.post(
        "/profiles",
        headers=headers,
        json={"nickname": "小树", "birth_year": 2018},
    ).json()


def test_health_checks_and_private_security_headers(client):
    assert client.get("/health/live").json() == {"status": "ok"}
    assert client.get("/health/ready").json() == {"status": "ready"}
    response = client.get("/health/live")
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["referrer-policy"] == "no-referrer"


def test_development_identity_is_disabled_outside_development(client, auth, monkeypatch):
    token = auth("must-not-work-in-production")["Authorization"]
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("DEV_AUTH_ENABLED", "false")
    get_settings.cache_clear()

    issued = client.post("/auth/dev", json={"dev_subject": "production-user"})
    assert issued.status_code == 404
    existing = client.get("/profiles", headers={"Authorization": token})
    assert existing.status_code == 401


def test_weather_post_keeps_location_out_of_url_and_enforces_profile_isolation(client, auth):
    owner = auth("weather-owner")
    other = auth("weather-other")
    profile = _profile(client, owner)
    payload = {
        "profile_id": profile["id"],
        "latitude": 1.3,
        "longitude": 103.8,
        "current_time": "2026-09-14T15:15:00+08:00",
    }
    response = client.post("/weather/recommendation", headers=owner, json=payload)
    assert response.status_code == 200
    assert response.json()["location_available"] is True
    assert "latitude" not in str(response.request.url)
    assert client.post("/weather/recommendation", headers=other, json=payload).status_code == 404


def test_weather_rejects_partial_coordinates(client, auth):
    headers = auth()
    profile = _profile(client, headers)
    response = client.post(
        "/weather/recommendation",
        headers=headers,
        json={"profile_id": profile["id"], "latitude": 1.3},
    )
    assert response.status_code == 422
