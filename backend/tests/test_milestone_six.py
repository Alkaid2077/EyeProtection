from datetime import date


def _profile(client, headers, nickname="小星星"):
    return client.post("/profiles", headers=headers, json={"nickname": nickname, "birth_year": 2018}).json()


def _record(client, headers, profile_id, exam_date, left=5.0, right=4.9, **extra):
    payload = {
        "profile_id": profile_id,
        "exam_date": exam_date.isoformat(),
        "left_visual_acuity": left,
        "right_visual_acuity": right,
        **extra,
    }
    response = client.post("/vision-records", headers=headers, json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def test_vision_record_p0_and_p1_fields_are_persisted(client, auth):
    headers = auth()
    profile = _profile(client, headers)
    body = _record(
        client,
        headers,
        profile["id"],
        date(2026, 9, 10),
        left=5.0,
        right=4.8,
        left_sphere=-1.25,
        right_sphere=-1.0,
        left_cylinder=-0.5,
        right_cylinder=-0.25,
        left_axis=90,
        right_axis=85,
        left_axial_length=24.12,
        right_axial_length=24.05,
        notes="复查，医生建议半年后复测",
    )
    assert body["left_visual_acuity"] == 5.0
    assert body["right_visual_acuity"] == 4.8
    assert body["left_sphere"] == -1.25
    assert body["right_axis"] == 85
    assert body["left_axial_length"] == 24.12
    assert body["notes"].startswith("复查")


def test_vision_record_allows_empty_advanced_fields(client, auth):
    headers = auth()
    profile = _profile(client, headers)
    body = _record(client, headers, profile["id"], date(2026, 9, 10))
    assert all(body[field] is None for field in (
        "left_sphere", "right_sphere", "left_cylinder", "right_cylinder",
        "left_axis", "right_axis", "left_axial_length", "right_axial_length",
    ))


def test_vision_validation_allows_independent_optional_fields_and_rejects_invalid_values(client, auth):
    headers = auth()
    profile = _profile(client, headers)
    base = {"profile_id": profile["id"], "exam_date": "2026-09-10", "left_visual_acuity": 5.0, "right_visual_acuity": 4.8}
    single_eye = client.post("/vision-records", headers=headers, json={**base, "left_axis": 90})
    assert single_eye.status_code == 201
    assert single_eye.json()["left_axis"] == 90
    assert single_eye.json()["right_axis"] is None
    assert client.post("/vision-records", headers=headers, json={**base, "left_axis": 90.5}).status_code == 422
    assert client.post("/vision-records", headers=headers, json={**base, "left_visual_acuity": 8}).status_code == 422
    assert client.post("/vision-records", headers=headers, json={**base, "left_axial_length": 9}).status_code == 422


def test_vision_history_is_newest_first_and_trend_is_oldest_first(client, auth):
    headers = auth()
    profile = _profile(client, headers)
    _record(client, headers, profile["id"], date(2026, 9, 1), left=4.8, right=4.7)
    _record(client, headers, profile["id"], date(2026, 9, 10), left=5.0, right=4.9)
    _record(client, headers, profile["id"], date(2026, 9, 5), left=4.9, right=4.8)
    history = client.get("/vision-records", headers=headers, params={"profile_id": profile["id"]})
    assert history.status_code == 200
    assert [item["exam_date"] for item in history.json()] == ["2026-09-10", "2026-09-05", "2026-09-01"]
    trend = client.get("/vision-trend", headers=headers, params={"profile_id": profile["id"]})
    assert trend.status_code == 200
    assert [item["exam_date"] for item in trend.json()["points"]] == ["2026-09-01", "2026-09-05", "2026-09-10"]


def test_vision_crud_and_profile_isolation(client, auth):
    owner = auth("owner")
    other = auth("other")
    profile = _profile(client, owner, "大宝")
    record = _record(client, owner, profile["id"], date(2026, 9, 10))
    assert client.get("/vision-records", headers=other, params={"profile_id": profile["id"]}).status_code == 404
    assert client.get("/vision-trend", headers=other, params={"profile_id": profile["id"]}).status_code == 404
    updated = client.patch(
        f"/vision-records/{record['id']}",
        headers=owner,
        json={"exam_date": "2026-09-11", "left_visual_acuity": 5.1, "right_visual_acuity": 5.0, "notes": "已复核"},
    )
    assert updated.status_code == 200
    assert updated.json()["left_visual_acuity"] == 5.1
    assert client.patch(
        f"/vision-records/{record['id']}",
        headers=other,
        json={"exam_date": "2026-09-11", "left_visual_acuity": 5.1, "right_visual_acuity": 5.0},
    ).status_code == 404
    assert client.delete(f"/vision-records/{record['id']}", headers=owner).status_code == 204
    assert client.get("/vision-records", headers=owner, params={"profile_id": profile["id"]}).json() == []
