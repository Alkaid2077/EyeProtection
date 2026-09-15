from datetime import date

MONTH = date(2026, 9, 15)


def _profile(client, headers, nickname, enabled=False, display_nickname=None):
    return client.post(
        "/profiles",
        headers=headers,
        json={
            "nickname": nickname,
            "birth_year": 2018,
            "leaderboard_enabled": enabled,
            "leaderboard_display_nickname": display_nickname or (f"{nickname}公开昵称" if enabled else None),
        },
    ).json()


def _log(client, headers, profile_id, target_date, minutes):
    response = client.post(
        "/outdoor-logs",
        headers=headers,
        json={"profile_id": profile_id, "date": target_date.isoformat(), "duration_minutes": minutes},
    )
    assert response.status_code == 201


def test_monthly_checkins_sum_same_day_and_badges(client, auth):
    headers = auth()
    profile = _profile(client, headers, "小星星", enabled=True)
    for offset in range(5):
        day = date(2026, 9, 1 + offset)
        _log(client, headers, profile["id"], day, 20)
        _log(client, headers, profile["id"], day, 10)
    _log(client, headers, profile["id"], date(2026, 9, 6), 29)
    body = client.get(
        "/leaderboards/monthly",
        headers=headers,
        params={"profile_id": profile["id"], "board_type": "national", "date": MONTH.isoformat()},
    ).json()
    assert body["current_checkin_days"] == 5
    assert body["entries"][0]["checkin_days"] == 5
    assert body["entries"][0]["rank"] == 1
    assert [item["earned"] for item in body["badges"]] == [True, False, False, False]


def test_month_switch_is_natural_calendar_and_does_not_carry_score(client, auth):
    headers = auth()
    profile = _profile(client, headers, "小月亮", enabled=True)
    _log(client, headers, profile["id"], date(2026, 8, 31), 120)
    _log(client, headers, profile["id"], date(2026, 9, 1), 30)
    august = client.get(
        "/leaderboards/monthly",
        headers=headers,
        params={"profile_id": profile["id"], "board_type": "national", "date": "2026-08-31"},
    ).json()
    september = client.get(
        "/leaderboards/monthly",
        headers=headers,
        params={"profile_id": profile["id"], "board_type": "national", "date": "2026-09-01"},
    ).json()
    assert august["current_checkin_days"] == 1
    assert september["current_checkin_days"] == 1


def test_national_opt_out_and_minimal_fields(client, auth):
    owner = auth("owner")
    other = auth("other")
    private = _profile(client, owner, "私密档案", enabled=False)
    public = _profile(client, other, "档案内昵称", enabled=True, display_nickname="公开昵称")
    _log(client, owner, private["id"], MONTH, 120)
    _log(client, other, public["id"], MONTH, 30)
    body = client.get(
        "/leaderboards/monthly",
        headers=owner,
        params={"profile_id": private["id"], "board_type": "national", "date": MONTH.isoformat()},
    ).json()
    assert body["opted_in"] is False
    assert body["current_checkin_days"] == 1
    assert [entry["display_nickname"] for entry in body["entries"]] == ["公开昵称"]
    assert "档案内昵称" not in str(body["entries"])
    assert set(body["entries"][0]) == {"display_nickname", "checkin_days", "rank"}
    assert body["current_rank"] is None


def test_same_score_has_same_rank_without_total_minute_tiebreak(client, auth):
    first_headers = auth("first")
    second_headers = auth("second")
    first = _profile(client, first_headers, "甲", enabled=True)
    second = _profile(client, second_headers, "乙", enabled=True)
    _log(client, first_headers, first["id"], date(2026, 9, 1), 30)
    _log(client, first_headers, first["id"], date(2026, 9, 2), 300)
    _log(client, second_headers, second["id"], date(2026, 9, 1), 30)
    _log(client, second_headers, second["id"], date(2026, 9, 2), 31)
    body = client.get(
        "/leaderboards/monthly",
        headers=first_headers,
        params={"profile_id": first["id"], "board_type": "national", "date": MONTH.isoformat()},
    ).json()
    assert {entry["checkin_days"] for entry in body["entries"]} == {2}
    assert {entry["rank"] for entry in body["entries"]} == {1}


def test_friend_board_is_account_scoped_and_profile_isolation_remains(client, auth):
    owner = auth("owner")
    other = auth("other")
    first = _profile(client, owner, "大宝", enabled=False)
    second = _profile(client, owner, "小宝", enabled=False)
    foreign = _profile(client, other, "别家", enabled=True)
    _log(client, owner, first["id"], MONTH, 30)
    _log(client, owner, second["id"], MONTH, 60)
    _log(client, other, foreign["id"], MONTH, 120)
    response = client.get(
        "/leaderboards/monthly",
        headers=owner,
        params={"profile_id": first["id"], "board_type": "friend", "date": MONTH.isoformat()},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["scope_note"].startswith("当前账户档案榜")
    assert {entry["display_nickname"] for entry in body["entries"]} == {"大宝", "小宝"}
    assert "别家" not in {entry["display_nickname"] for entry in body["entries"]}
    assert client.get(
        "/leaderboards/monthly",
        headers=other,
        params={"profile_id": first["id"], "board_type": "friend"},
    ).status_code == 404


def test_national_opt_in_requires_separate_public_nickname_and_opt_out_is_immediate(client, auth):
    headers = auth("privacy-owner")
    profile = _profile(client, headers, "家庭档案名")
    assert client.patch(
        f"/profiles/{profile['id']}", headers=headers, json={"leaderboard_enabled": True}
    ).status_code == 422
    enabled = client.patch(
        f"/profiles/{profile['id']}",
        headers=headers,
        json={"leaderboard_enabled": True, "leaderboard_display_nickname": "  小太阳  "},
    )
    assert enabled.status_code == 200
    assert enabled.json()["leaderboard_display_nickname"] == "小太阳"
    visible = client.get(
        "/leaderboards/monthly",
        headers=headers,
        params={"profile_id": profile["id"], "board_type": "national", "date": MONTH.isoformat()},
    ).json()
    assert [entry["display_nickname"] for entry in visible["entries"]] == ["小太阳"]
    assert client.patch(
        f"/profiles/{profile['id']}", headers=headers, json={"leaderboard_enabled": False}
    ).status_code == 200
    hidden = client.get(
        "/leaderboards/monthly",
        headers=headers,
        params={"profile_id": profile["id"], "board_type": "national", "date": MONTH.isoformat()},
    ).json()
    assert hidden["entries"] == []
    assert hidden["current_rank"] is None


def test_all_monthly_badge_thresholds_are_earned_at_twenty_eight_days(client, auth):
    headers = auth("badge-owner")
    profile = _profile(client, headers, "徽章档案")
    for day in range(1, 29):
        _log(client, headers, profile["id"], date(2026, 9, day), 30)
    body = client.get(
        "/leaderboards/monthly",
        headers=headers,
        params={"profile_id": profile["id"], "board_type": "friend", "date": MONTH.isoformat()},
    ).json()
    assert body["current_checkin_days"] == 28
    assert [item["days_required"] for item in body["badges"]] == [5, 10, 20, 28]
    assert all(item["earned"] for item in body["badges"])
