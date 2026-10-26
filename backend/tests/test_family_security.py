"""Security regressions for the small parent/child binding surface."""

from datetime import datetime, timedelta


def _profile(client, headers):
    response = client.post(
        "/profiles",
        headers=headers,
        json={"nickname": "小宝", "birth_year": 2018},
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_bind_code_is_short_lived_and_single_use(client, auth):
    child = auth("security-child")
    parent = auth("security-parent")
    profile = _profile(client, child)

    issued = client.post("/family/bind-code", headers=child, json={"profile_id": profile["id"]})
    assert issued.status_code == 200
    expiry = datetime.fromisoformat(issued.json()["expires_at"])
    assert expiry - datetime.now(expiry.tzinfo) < timedelta(minutes=11)

    assert client.post("/family/bind", headers=parent, json={"code": issued.json()["code"]}).status_code == 200
    # 兑换会清掉 code，不能重复绑定。
    assert client.post("/family/bind", headers=auth("security-parent-2"), json={"code": issued.json()["code"]}).status_code == 404


def test_family_readonly_logs_hide_location_text(client, auth):
    child = auth("location-child")
    parent = auth("location-parent")
    profile = _profile(client, child)
    code = client.post("/family/bind-code", headers=child, json={"profile_id": profile["id"]}).json()["code"]
    assert client.post("/family/bind", headers=parent, json={"code": code}).status_code == 200

    created = client.post(
        "/outdoor-logs",
        headers=child,
        json={"profile_id": profile["id"], "date": "2026-10-26", "duration_minutes": 30, "location_text": "精确小区地址"},
    )
    assert created.status_code == 201
    logs = client.get(f"/family/profiles/{profile['id']}/outdoor-logs", headers=parent).json()
    assert logs[0]["location_text"] is None


def test_family_bind_attempts_are_rate_limited(client, auth):
    parent = auth("rate-limited-parent")
    for _ in range(5):
        response = client.post("/family/bind", headers=parent, json={"code": "000000"})
        assert response.status_code == 404
    blocked = client.post("/family/bind", headers=parent, json={"code": "000000"})
    assert blocked.status_code == 429
