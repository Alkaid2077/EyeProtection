"""Milestone eleven: family binding, fixed outdoor plans, eye-care check-ins,
week boundary regression, /health/db probe and extended log source values."""

from datetime import date, timedelta

from app.services.metrics import period_bounds


def _profile(client, headers, nickname="小朋友"):
    return client.post(
        "/profiles",
        headers=headers,
        json={"nickname": nickname, "birth_year": 2018},
    ).json()


def _log(client, headers, profile_id, target_date, minutes, source="manual"):
    response = client.post(
        "/outdoor-logs",
        headers=headers,
        json={
            "profile_id": profile_id,
            "date": target_date.isoformat(),
            "duration_minutes": minutes,
            "source": source,
        },
    )
    assert response.status_code == 201
    return response.json()


# ---------- ⑥ 家庭绑定 ----------


def test_bind_code_only_owner_can_generate(client, auth):
    owner = auth("bind-owner")
    other = auth("bind-other")
    profile = _profile(client, owner)
    response = client.post("/family/bind-code", headers=other, json={"profile_id": profile["id"]})
    assert response.status_code == 404
    assert client.post("/family/bind-code", headers=owner, json={"profile_id": profile["id"]}).status_code == 200


def test_full_family_bind_flow_and_readonly_view(client, auth):
    child = auth("family-child")
    parent = auth("family-parent")
    profile = _profile(client, child, "小宝")

    issued = client.post("/family/bind-code", headers=child, json={"profile_id": profile["id"]})
    assert issued.status_code == 200
    body = issued.json()
    assert len(body["code"]) == 6 and body["code"].isdigit()
    assert body["expires_at"]

    bound = client.post("/family/bind", headers=parent, json={"code": body["code"]})
    assert bound.status_code == 200
    assert bound.json()["id"] == profile["id"]
    assert bound.json()["nickname"] == "小宝"

    # 家长列表看到孩子档案与今日时长
    members = client.get("/family/members", headers=parent).json()
    assert len(members) == 1
    assert members[0]["profile"]["id"] == profile["id"]
    assert members[0]["today_minutes"] == 0

    _log(client, child, profile["id"], date.today(), 45)
    members = client.get("/family/members", headers=parent).json()
    assert members[0]["today_minutes"] == 45

    # 家长只读：户外记录与每日达标情况可见
    logs = client.get(
        f"/family/profiles/{profile['id']}/outdoor-logs", headers=parent
    ).json()
    assert len(logs) == 1 and logs[0]["duration_minutes"] == 45
    daily = client.get(
        f"/family/profiles/{profile['id']}/metrics/daily",
        headers=parent,
        params={"date": date.today().isoformat()},
    ).json()
    assert daily["outdoor_minutes"] == 45

    # 家长不能改写孩子记录：没有任何写接口开放给绑定关系
    assert client.delete(f"/outdoor-logs/{logs[0]['id']}", headers=parent).status_code == 404


def test_cannot_bind_own_profile(client, auth):
    me = auth("self-binder")
    profile = _profile(client, me)
    code = client.post("/family/bind-code", headers=me, json={"profile_id": profile["id"]}).json()["code"]
    response = client.post("/family/bind", headers=me, json={"code": code})
    assert response.status_code == 422
    assert "自己" in response.json()["detail"]


def test_invalid_code_is_404(client, auth):
    parent = auth("invalid-code-parent")
    response = client.post("/family/bind", headers=parent, json={"code": "000000"})
    assert response.status_code == 404
    assert "重新生成" in response.json()["detail"]


def test_refreshing_code_invalidates_previous_code(client, auth):
    child = auth("rotate-child")
    parent = auth("rotate-parent")
    profile = _profile(client, child)
    first = client.post("/family/bind-code", headers=child, json={"profile_id": profile["id"]}).json()["code"]
    second = client.post("/family/bind-code", headers=child, json={"profile_id": profile["id"]}).json()["code"]
    assert first != second
    assert client.post("/family/bind", headers=parent, json={"code": first}).status_code == 404
    assert client.post("/family/bind", headers=parent, json={"code": second}).status_code == 200


def test_expired_code_is_404(client, auth, monkeypatch):
    child = auth("expire-child")
    parent = auth("expire-parent")
    profile = _profile(client, child)
    code = client.post("/family/bind-code", headers=child, json={"profile_id": profile["id"]}).json()["code"]

    import app.api.routes as routes_mod

    real_datetime = routes_mod.datetime

    class _LateNow:
        @classmethod
        def now(cls, *args, **kwargs):
            return real_datetime.now() + timedelta(hours=25)

    monkeypatch.setattr(routes_mod, "datetime", _LateNow)
    response = client.post("/family/bind", headers=parent, json={"code": code})
    assert response.status_code == 404


def test_unrelated_user_cannot_read_family_profile(client, auth):
    child = auth("private-child")
    stranger = auth("private-stranger")
    profile = _profile(client, child)
    code = client.post("/family/bind-code", headers=child, json={"profile_id": profile["id"]}).json()["code"]
    client.post("/family/bind", headers=auth("private-parent"), json={"code": code})
    assert client.get(f"/family/profiles/{profile['id']}/outdoor-logs", headers=stranger).status_code == 404
    assert client.get(
        f"/family/profiles/{profile['id']}/metrics/daily",
        headers=stranger,
        params={"date": date.today().isoformat()},
    ).status_code == 404


# ---------- ⑨ 固定户外时段 ----------


def test_outdoor_plan_crud_and_ownership(client, auth):
    owner = auth("plan-owner")
    other = auth("plan-other")
    profile = _profile(client, owner)
    pid = profile["id"]

    assert client.get("/outdoor-plans", headers=owner, params={"profile_id": pid}).json() == []

    morning = client.post(
        "/outdoor-plans",
        headers=owner,
        json={
            "profile_id": pid,
            "weekday_group": "weekday",
            "start_time": "07:00:00",
            "end_time": "08:00:00",
        },
    )
    assert morning.status_code == 201
    plan_id = morning.json()["id"]
    assert morning.json()["enabled"] is True

    weekend_slot = client.post(
        "/outdoor-plans",
        headers=owner,
        json={
            "profile_id": pid,
            "weekday_group": "weekend",
            "start_time": "09:30:00",
            "end_time": "10:30:00",
            "enabled": False,
        },
    )
    assert weekend_slot.status_code == 201

    listed = client.get("/outdoor-plans", headers=owner, params={"profile_id": pid}).json()
    assert len(listed) == 2

    patched = client.patch(
        f"/outdoor-plans/{plan_id}",
        headers=owner,
        json={"enabled": False, "end_time": "07:45:00"},
    )
    assert patched.status_code == 200
    assert patched.json()["enabled"] is False
    assert patched.json()["end_time"] == "07:45:00"

    assert client.delete(f"/outdoor-plans/{plan_id}", headers=owner).status_code == 204
    assert client.get("/outdoor-plans", headers=owner, params={"profile_id": pid}).json() == [weekend_slot.json()]

    # 非属主全部 404
    assert client.get("/outdoor-plans", headers=other, params={"profile_id": pid}).status_code == 404
    assert client.delete(f"/outdoor-plans/{weekend_slot.json()['id']}", headers=other).status_code == 404


def test_outdoor_plan_requires_end_after_start(client, auth):
    owner = auth("plan-time-owner")
    profile = _profile(client, owner)
    response = client.post(
        "/outdoor-plans",
        headers=owner,
        json={
            "profile_id": profile["id"],
            "weekday_group": "weekday",
            "start_time": "08:00:00",
            "end_time": "07:00:00",
        },
    )
    assert response.status_code == 422


# ---------- ⑪ 今日护眼轨迹 ----------


def test_eye_care_log_idempotent_checkin_and_delete(client, auth):
    owner = auth("care-owner")
    other = auth("care-other")
    profile = _profile(client, owner)
    pid = profile["id"]
    today = date.today().isoformat()

    first = client.post(
        "/eye-care-logs",
        headers=owner,
        json={"profile_id": pid, "date": today, "task_key": "outdoor_checkin"},
    )
    assert first.status_code == 201
    log_id = first.json()["id"]

    # 重复勾选同一天同一任务：幂等返回原记录
    second = client.post(
        "/eye-care-logs",
        headers=owner,
        json={"profile_id": pid, "date": today, "task_key": "outdoor_checkin"},
    )
    assert second.status_code in (200, 201)
    assert second.json()["id"] == log_id

    client.post(
        "/eye-care-logs",
        headers=owner,
        json={"profile_id": pid, "date": today, "task_key": "look_far"},
    )
    listed = client.get("/eye-care-logs", headers=owner, params={"profile_id": pid, "date": today}).json()
    assert {item["task_key"] for item in listed} == {"outdoor_checkin", "look_far"}

    assert client.delete(f"/eye-care-logs/{log_id}", headers=owner).status_code == 204
    listed = client.get("/eye-care-logs", headers=owner, params={"profile_id": pid, "date": today}).json()
    assert {item["task_key"] for item in listed} == {"look_far"}

    # 非属主 404
    assert client.get("/eye-care-logs", headers=other, params={"profile_id": pid}).status_code == 404
    assert client.post(
        "/eye-care-logs",
        headers=other,
        json={"profile_id": pid, "date": today, "task_key": "eye_exercise"},
    ).status_code == 404


# ---------- ② 周统计边界（周一为起始，只验证不改） ----------


def test_week_bounds_sunday_and_monday_anchors():
    start, end = period_bounds("week", date(2026, 10, 25))
    assert start == date(2026, 10, 19)
    assert end == date(2026, 10, 25)
    start, end = period_bounds("week", date(2026, 10, 26))
    assert start == date(2026, 10, 26)
    assert end == date(2026, 11, 1)


def test_week_goal_days_counted_from_logs(client, auth):
    owner = auth("week-boundary-owner")
    profile = _profile(client, owner)
    pid = profile["id"]
    # 目标 120 分钟：19 日达标、20 日不足、21 日达标，其余为 0
    _log(client, owner, pid, date(2026, 10, 19), 120)
    _log(client, owner, pid, date(2026, 10, 20), 60)
    _log(client, owner, pid, date(2026, 10, 21), 120)
    body = client.get(
        "/metrics/weekly", headers=owner, params={"profile_id": pid, "date": "2026-10-25"}
    ).json()
    assert body["start_date"] == "2026-10-19"
    assert body["end_date"] == "2026-10-25"
    assert body["goal_days"] == 2


# ---------- ⑧ 数据库探活 ----------


def test_health_db_reports_ok(client):
    response = client.get("/health/db")
    assert response.status_code == 200
    assert response.json() == {"ok": True, "database": "sqlite"}


# ---------- ⑤ source 扩展 ----------


def test_outdoor_log_accepts_location_and_auto_plan_sources(client, auth):
    owner = auth("source-owner")
    profile = _profile(client, owner)
    logged = _log(client, owner, profile["id"], date.today(), 30, source="auto_plan")
    assert logged["source"] == "auto_plan"
    logged = _log(client, owner, profile["id"], date.today(), 30, source="location")
    assert logged["source"] == "location"
    bad = client.post(
        "/outdoor-logs",
        headers=owner,
        json={"profile_id": profile["id"], "date": date.today().isoformat(), "duration_minutes": 30, "source": "nonsense"},
    )
    assert bad.status_code == 422
