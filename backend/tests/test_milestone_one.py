from datetime import date, timedelta


def make_profile(client, headers, nickname="大宝"):
    response = client.post("/profiles", headers=headers, json={"nickname": nickname, "birth_year": 2018})
    assert response.status_code == 201
    return response.json()


def test_create_profile_and_isolation(client, auth):
    first = auth("first")
    second = auth("second")
    profile = make_profile(client, first)
    assert profile["daily_outdoor_goal_minutes"] == 120
    assert [item["nickname"] for item in client.get("/profiles", headers=first).json()] == ["大宝"]
    assert client.get("/profiles", headers=second).json() == []
    assert client.patch(f"/profiles/{profile['id']}", headers=second, json={"nickname": "越权"}).status_code == 404
    updated = client.patch(
        f"/profiles/{profile['id']}", headers=first, json={"nickname": "小星星"}
    )
    assert updated.status_code == 200
    assert updated.json()["nickname"] == "小星星"
    assert client.delete(f"/profiles/{profile['id']}", headers=second).status_code == 404
    assert client.delete(f"/profiles/{profile['id']}", headers=first).status_code == 204
    assert client.get("/profiles", headers=first).json() == []


def test_outdoor_logs_metrics_dates_validation_and_permissions(client, auth):
    first = auth("first")
    second = auth("second")
    profile = make_profile(client, first)
    today = date.today()
    base = {"profile_id": profile["id"], "date": today.isoformat(), "duration_minutes": 35}
    assert client.post("/outdoor-logs", headers=first, json=base).status_code == 201
    assert client.post("/outdoor-logs", headers=first, json={**base, "duration_minutes": 25, "location_text": "公园"}).status_code == 201
    assert client.post("/outdoor-logs", headers=first, json={**base, "date": (today - timedelta(days=1)).isoformat(), "duration_minutes": 90}).status_code == 201
    metrics = client.get("/metrics/daily", headers=first, params={"profile_id": profile["id"], "date": today.isoformat()}).json()
    assert metrics["outdoor_minutes"] == 60
    assert metrics["remaining_minutes"] == 60
    assert client.post("/outdoor-logs", headers=first, json={**base, "duration_minutes": 0}).status_code == 422
    assert client.get("/outdoor-logs", headers=second, params={"profile_id": profile["id"]}).status_code == 404
    assert client.post("/outdoor-logs", headers=second, json=base).status_code == 404


def test_time_pair_validation(client, auth):
    headers = auth()
    profile = make_profile(client, headers)
    payload = {"profile_id": profile["id"], "date": date.today().isoformat(), "duration_minutes": 30, "start_time": "10:00:00"}
    assert client.post("/outdoor-logs", headers=headers, json=payload).status_code == 422
    mismatch = {
        **payload,
        "start_time": "10:00:00",
        "end_time": "11:00:00",
        "duration_minutes": 30,
    }
    assert client.post("/outdoor-logs", headers=headers, json=mismatch).status_code == 422
    assert client.patch(
        f"/profiles/{profile['id']}", headers=headers, json={"nickname": None}
    ).status_code == 422


def test_profile_nickname_length_is_limited(client, auth):
    headers = auth()
    too_long = "阳光小队员" * 3
    response = client.post("/profiles", headers=headers, json={"nickname": too_long, "birth_year": 2018})
    assert response.status_code == 422

    profile = make_profile(client, headers)
    updated = client.patch(f"/profiles/{profile['id']}", headers=headers, json={"nickname": too_long})
    assert updated.status_code == 422
