from datetime import date, time

from app.repositories.outdoor import deduplicated_outdoor_minutes


TARGET_DATE = date(2026, 10, 26)


def test_interval_union_keeps_disjoint_ranges_and_untimed_minutes():
    rows = [
        (time(10, 0), time(11, 0), 60),
        (time(10, 30), time(11, 30), 60),
        (time(12, 0), time(12, 15), 15),
        (None, None, 15),
    ]
    assert deduplicated_outdoor_minutes(rows) == 120


def _profile(client, headers, *, public=False):
    payload = {
        "nickname": "去重测试",
        "birth_year": 2018,
        "leaderboard_enabled": public,
    }
    if public:
        payload["leaderboard_display_nickname"] = "去重公开昵称"
    response = client.post("/profiles", headers=headers, json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def _log(client, headers, profile_id, minutes, *, source="manual", start=None, end=None):
    payload = {
        "profile_id": profile_id,
        "date": TARGET_DATE.isoformat(),
        "duration_minutes": minutes,
        "source": source,
    }
    if start is not None:
        payload.update(start_time=start, end_time=end)
    response = client.post("/outdoor-logs", headers=headers, json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def test_daily_and_period_metrics_union_timed_rows_and_add_untimed_rows(client, auth):
    headers = auth("interval-dedup")
    profile = _profile(client, headers)
    profile_id = profile["id"]

    # The planned estimate is later backed by real records from every timed
    # entry path.  Their interval union is 17:00-18:45 = 105 minutes, not the
    # sum of all four rows.  The untimed 15-minute row remains additive.
    _log(client, headers, profile_id, 60, source="auto_plan", start="17:00", end="18:00")
    _log(client, headers, profile_id, 60, source="manual", start="17:00", end="18:00")
    _log(client, headers, profile_id, 60, source="timer", start="17:30", end="18:30")
    _log(client, headers, profile_id, 30, source="location", start="18:15", end="18:45")
    _log(client, headers, profile_id, 15, source="voice")

    daily = client.get(
        "/metrics/daily",
        headers=headers,
        params={"profile_id": profile_id, "date": TARGET_DATE.isoformat()},
    )
    assert daily.status_code == 200
    assert daily.json()["outdoor_minutes"] == 120

    weekly = client.get(
        "/metrics/weekly",
        headers=headers,
        params={"profile_id": profile_id, "date": TARGET_DATE.isoformat()},
    )
    assert weekly.status_code == 200
    assert weekly.json()["outdoor_total_minutes"] == 120


def test_leaderboard_does_not_turn_duplicate_twenty_minute_intervals_into_checkin(client, auth):
    headers = auth("leaderboard-interval-dedup")
    profile = _profile(client, headers, public=True)
    profile_id = profile["id"]

    _log(client, headers, profile_id, 20, source="auto_plan", start="17:00", end="17:20")
    _log(client, headers, profile_id, 20, source="timer", start="17:00", end="17:20")

    response = client.get(
        "/leaderboards/monthly",
        headers=headers,
        params={"profile_id": profile_id, "board_type": "national", "date": TARGET_DATE.isoformat()},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["current_checkin_days"] == 0
    assert body["entries"][0]["checkin_days"] == 0
