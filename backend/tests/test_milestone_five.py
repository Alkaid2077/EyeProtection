from datetime import date


def _profile(client, headers, nickname="小星星"):
    return client.post("/profiles", headers=headers, json={"nickname": nickname, "birth_year": 2018}).json()


def _log(client, headers, profile_id, target_date, minutes):
    response = client.post(
        "/outdoor-logs",
        headers=headers,
        json={"profile_id": profile_id, "date": target_date.isoformat(), "duration_minutes": minutes},
    )
    assert response.status_code == 201


def test_empty_period_metrics_and_template_daily_report(client, auth):
    headers = auth()
    profile = _profile(client, headers)
    weekly = client.get("/metrics/weekly", headers=headers, params={"profile_id": profile["id"], "date": "2026-09-09"})
    assert weekly.status_code == 200
    body = weekly.json()
    assert body["start_date"] == "2026-09-07"
    assert body["end_date"] == "2026-09-13"
    assert body["outdoor_total_minutes"] == 0
    assert body["daily_average_minutes"] == 0
    assert body["goal_days"] == body["checkin_days"] == body["longest_streak"] == 0
    assert body["period_over_period_change"] is None

    daily = client.get("/reports/daily", headers=headers, params={"profile_id": profile["id"], "date": "2026-09-09"})
    assert daily.status_code == 200
    assert daily.json()["suggestion"]
    assert daily.json()["checkin_earned"] is False


def test_week_metrics_sum_same_day_logs_and_streak(client, auth):
    headers = auth()
    profile = _profile(client, headers)
    profile_id = profile["id"]
    _log(client, headers, profile_id, date(2026, 9, 7), 20)
    _log(client, headers, profile_id, date(2026, 9, 7), 15)
    _log(client, headers, profile_id, date(2026, 9, 8), 120)
    _log(client, headers, profile_id, date(2026, 9, 9), 30)
    _log(client, headers, profile_id, date(2026, 9, 12), 30)
    body = client.get("/metrics/weekly", headers=headers, params={"profile_id": profile_id, "date": "2026-09-09"}).json()
    assert body["outdoor_total_minutes"] == 215
    assert body["daily_average_minutes"] == round(215 / 7, 2)
    assert body["goal_days"] == 1
    assert body["checkin_days"] == 4
    assert body["longest_streak"] == 3
    assert body["weekday_average_minutes"] == round((35 + 120 + 30) / 5, 2)
    assert body["weekend_average_minutes"] == 15


def test_one_day_metrics_and_daily_report_use_the_same_source_totals(client, auth):
    headers = auth()
    profile = _profile(client, headers)
    target = date(2026, 9, 10)
    _log(client, headers, profile["id"], target, 45)
    weekly = client.get("/metrics/weekly", headers=headers, params={"profile_id": profile["id"], "date": target.isoformat()}).json()
    assert weekly["outdoor_total_minutes"] == 45
    assert weekly["goal_days"] == 0
    assert weekly["checkin_days"] == 1
    assert weekly["longest_streak"] == 1
    daily = client.get("/reports/daily", headers=headers, params={"profile_id": profile["id"], "date": target.isoformat()}).json()
    assert daily["outdoor_minutes"] == 45
    assert daily["checkin_earned"] is True
    assert daily["goal_met"] is False


def test_first_week_without_previous_records_uses_friendly_comparison_copy(client, auth):
    headers = auth()
    profile = _profile(client, headers)
    _log(client, headers, profile["id"], date(2026, 9, 9), 60)
    report = client.get(
        "/reports/weekly",
        headers=headers,
        params={"profile_id": profile["id"], "date": "2026-09-09"},
    )
    assert report.status_code == 200
    body = report.json()
    assert body["change_vs_last_week"] is None
    assert "第一周" in body["interpretation"]
    assert "没有上周记录" in body["interpretation"]


def test_complete_seven_day_week_calculates_goal_checkins_and_streak(client, auth):
    headers = auth()
    profile = _profile(client, headers)
    for offset in range(7):
        _log(client, headers, profile["id"], date(2026, 9, 7 + offset), 120)
    body = client.get("/metrics/weekly", headers=headers, params={"profile_id": profile["id"], "date": "2026-09-13"}).json()
    assert body["outdoor_total_minutes"] == 840
    assert body["daily_average_minutes"] == 120
    assert body["goal_days"] == body["checkin_days"] == body["longest_streak"] == 7
    assert body["weekday_average_minutes"] == 120
    assert body["weekend_average_minutes"] == 120


def test_week_over_week_change_and_cross_week_boundaries(client, auth):
    headers = auth()
    profile = _profile(client, headers)
    _log(client, headers, profile["id"], date(2026, 8, 31), 50)
    _log(client, headers, profile["id"], date(2026, 9, 7), 100)
    body = client.get("/metrics/weekly", headers=headers, params={"profile_id": profile["id"], "date": "2026-09-08"}).json()
    assert body["start_date"] == "2026-09-07"
    assert body["end_date"] == "2026-09-13"
    assert body["period_over_period_change"] == 1.0
    report = client.get("/reports/weekly", headers=headers, params={"profile_id": profile["id"], "date": "2026-09-08"}).json()
    assert report["change_vs_last_week"] == 1.0
    assert report["interpretation_source"] == "template"
    assert "100" in report["interpretation"]


def test_month_metrics_cover_month_start_end_and_previous_month(client, auth):
    headers = auth()
    profile = _profile(client, headers)
    profile_id = profile["id"]
    _log(client, headers, profile_id, date(2026, 8, 31), 60)
    _log(client, headers, profile_id, date(2026, 9, 1), 120)
    _log(client, headers, profile_id, date(2026, 9, 30), 30)
    body = client.get("/metrics/monthly", headers=headers, params={"profile_id": profile_id, "date": "2026-09-30"}).json()
    assert body["start_date"] == "2026-09-01"
    assert body["end_date"] == "2026-09-30"
    assert body["days_in_period"] == 30
    assert body["outdoor_total_minutes"] == 150
    assert body["goal_days"] == 1
    assert body["checkin_days"] == 2
    assert body["period_over_period_change"] == 1.5
    report = client.get("/reports/monthly", headers=headers, params={"profile_id": profile_id, "date": "2026-09-30"}).json()
    assert report["change_vs_last_month"] == 1.5


def test_current_month_excludes_future_days_and_compares_equal_elapsed_days(client, auth):
    today = date.today()
    month_start = today.replace(day=1)
    previous_end = month_start.fromordinal(month_start.toordinal() - 1)
    previous_start = previous_end.replace(day=1)
    comparable_previous_day = previous_start.fromordinal(
        previous_start.toordinal() + min(today.day - 1, previous_end.day - 1)
    )
    headers = auth()
    profile = _profile(client, headers)
    _log(client, headers, profile["id"], comparable_previous_day, 30)
    _log(client, headers, profile["id"], today, 60)

    body = client.get(
        "/metrics/monthly",
        headers=headers,
        params={"profile_id": profile["id"], "date": today.isoformat()},
    ).json()
    assert body["end_date"] == today.isoformat()
    assert body["days_in_period"] == today.day
    assert body["daily_average_minutes"] == round(60 / today.day, 2)
    assert body["period_over_period_change"] == 1.0


def test_any_date_inside_current_period_still_excludes_future_days(client, auth, monkeypatch):
    from app.services import metrics

    today = date(2026, 11, 10)
    monkeypatch.setattr(metrics, "shanghai_today", lambda: today)
    headers = auth()
    profile = _profile(client, headers)
    _log(client, headers, profile["id"], today, 60)

    weekly = client.get(
        "/metrics/weekly",
        headers=headers,
        params={"profile_id": profile["id"], "date": "2026-11-09"},
    ).json()
    assert weekly["start_date"] == "2026-11-09"
    assert weekly["end_date"] == today.isoformat()
    assert weekly["days_in_period"] == 2
    assert weekly["daily_average_minutes"] == 30

    monthly = client.get(
        "/metrics/monthly",
        headers=headers,
        params={"profile_id": profile["id"], "date": "2026-11-01"},
    ).json()
    assert monthly["start_date"] == "2026-11-01"
    assert monthly["end_date"] == today.isoformat()
    assert monthly["days_in_period"] == 10
    assert monthly["daily_average_minutes"] == 6


def test_report_profile_isolation_and_failed_llm_keeps_metrics(client, auth, monkeypatch):
    owner = auth("owner")
    other = auth("other")
    profile = _profile(client, owner, "大宝")
    _log(client, owner, profile["id"], date(2026, 9, 10), 60)
    assert client.get("/reports/weekly", headers=other, params={"profile_id": profile["id"]}).status_code == 404

    from app.services import reports

    class BrokenProvider:
        async def generate_report(self, metrics):
            raise RuntimeError("timeout")

    monkeypatch.setattr(reports, "get_llm_provider", lambda name: BrokenProvider())
    response = client.get("/reports/monthly", headers=owner, params={"profile_id": profile["id"], "date": "2026-09-10"})
    assert response.status_code == 200
    body = response.json()
    assert body["outdoor_total_minutes"] == 60
    assert body["interpretation_source"] == "template"
    assert "60" in body["interpretation"]
