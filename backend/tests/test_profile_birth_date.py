from datetime import date, timedelta


def test_profile_accepts_exact_birth_date_and_keeps_year_consistent(client, auth):
    response = client.post(
        "/profiles",
        headers=auth(),
        json={"nickname": "小月亮", "birth_date": "2025-11-09"},
    )
    assert response.status_code == 201
    assert response.json()["birth_date"] == "2025-11-09"
    assert response.json()["birth_year"] == 2025


def test_profile_rejects_future_or_inconsistent_birth_date(client, auth):
    headers = auth()
    future = (date.today() + timedelta(days=1)).isoformat()
    assert client.post(
        "/profiles", headers=headers, json={"nickname": "未来", "birth_date": future}
    ).status_code == 422
    assert client.post(
        "/profiles",
        headers=headers,
        json={"nickname": "冲突", "birth_year": 2020, "birth_date": "2021-01-01"},
    ).status_code == 422


def test_legacy_birth_year_remains_readable_and_can_be_completed(client, auth):
    headers = auth()
    profile = client.post(
        "/profiles", headers=headers, json={"nickname": "旧档案", "birth_year": 2018}
    ).json()
    assert profile["birth_date"] is None
    updated = client.patch(
        f"/profiles/{profile['id']}", headers=headers, json={"birth_date": "2018-06-12"}
    )
    assert updated.status_code == 200
    assert updated.json()["birth_date"] == "2018-06-12"
    assert updated.json()["birth_year"] == 2018
