from datetime import date


def make_profile(client, headers):
    response = client.post(
        "/profiles",
        headers=headers,
        json={"nickname": "大宝", "birth_year": 2018},
    )
    assert response.status_code == 201
    return response.json()


def test_timer_source_is_persisted_and_metrics_include_it(client, auth):
    headers = auth()
    profile = make_profile(client, headers)
    today = date.today().isoformat()
    response = client.post(
        "/outdoor-logs",
        headers=headers,
        json={
            "profile_id": profile["id"],
            "date": today,
            "start_time": "16:00",
            "end_time": "16:30",
            "duration_minutes": 30,
            "source": "timer",
        },
    )
    assert response.status_code == 201
    assert response.json()["source"] == "timer"
    metrics = client.get(
        "/metrics/daily",
        headers=headers,
        params={"profile_id": profile["id"], "date": today},
    )
    assert metrics.status_code == 200
    assert metrics.json()["outdoor_minutes"] == 30


def test_unknown_outdoor_source_is_rejected(client, auth):
    headers = auth()
    profile = make_profile(client, headers)
    response = client.post(
        "/outdoor-logs",
        headers=headers,
        json={
            "profile_id": profile["id"],
            "date": date.today().isoformat(),
            "duration_minutes": 10,
            "source": "imported",
        },
    )
    assert response.status_code == 422
