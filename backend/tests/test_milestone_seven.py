from datetime import date

from app.services.exercise_content import ExerciseContent


def create_profile(client, headers, nickname="大宝"):
    response = client.post("/profiles", headers=headers, json={"nickname": nickname, "birth_year": 2017})
    assert response.status_code == 201
    return response.json()


def test_fixed_content_is_explicit_placeholder_without_dynamic_medical_copy(client):
    response = client.get("/exercise-content")
    assert response.status_code == 200
    content = response.json()
    assert len(content) == 8
    assert {item["content_version"] for item in content} == {"review-required-v1"}
    assert all(item["audio_status"] == "unavailable" and item["audio_url"] is None and item["ready"] is False for item in content)
    assert all("尚未配置" in item["instruction"] for item in content)


def test_exercise_plan_create_update_delete_and_profile_isolation(client, auth):
    owner = auth("exercise-owner")
    other = auth("exercise-other")
    profile = create_profile(client, owner)
    other_profile = create_profile(client, other, "小星")

    created = client.post(
        "/exercise-plans",
        headers=owner,
        json={"profile_id": profile["id"], "weekday": 0, "planned_time": "17:30", "enabled": True},
    )
    assert created.status_code == 201
    plan = created.json()
    assert plan["planned_time"].startswith("17:30")
    assert client.get("/exercise-plans", headers=other, params={"profile_id": profile["id"]}).status_code == 404
    assert client.post(
        "/exercise-plans",
        headers=owner,
        json={"profile_id": profile["id"], "weekday": 7, "planned_time": "17:30", "enabled": True},
    ).status_code == 422

    updated = client.patch(f"/exercise-plans/{plan['id']}", headers=owner, json={"enabled": False})
    assert updated.status_code == 200
    assert updated.json()["enabled"] is False
    assert client.patch(f"/exercise-plans/{plan['id']}", headers=owner, json={"planned_time": None}).status_code == 422
    assert client.patch(f"/exercise-plans/{plan['id']}", headers=other, json={"enabled": True}).status_code == 404
    assert client.delete(f"/exercise-plans/{plan['id']}", headers=other).status_code == 404
    assert client.get("/exercise-plans", headers=owner, params={"profile_id": other_profile["id"]}).status_code == 404
    assert client.delete(f"/exercise-plans/{plan['id']}", headers=owner).status_code == 204


def test_only_completed_sessions_are_logged_and_same_day_can_have_multiple_logs(client, auth, monkeypatch):
    headers = auth("exercise-log-owner")
    profile = create_profile(client, headers)
    payload = {"profile_id": profile["id"], "date": str(date.today()), "planned_time": "17:30", "content_version": "review-required-v1"}
    assert client.post("/exercise-logs", headers=headers, json={**payload, "completed": False}).status_code == 422
    assert client.get("/exercise-logs", headers=headers, params={"profile_id": profile["id"], "date": str(date.today())}).json() == []

    assert client.post("/exercise-logs", headers=headers, json={**payload, "completed": True}).status_code == 409
    monkeypatch.setattr(
        "app.api.routes.get_exercise_content",
        lambda: (
            ExerciseContent(
                content_version="approved-test-v1",
                section_id="section-1",
                title="测试固定课程",
                illustration_url="https://static.example.test/exercise/section-1.png",
                instruction="测试专用固定内容",
                safety_note="测试专用安全提示",
                audio_url="https://static.example.test/exercise/section-1.mp3",
                ready=True,
                duration_seconds=1,
            ),
        ),
    )
    assert client.post(
        "/exercise-logs",
        headers=headers,
        json={**payload, "completed": True, "content_version": "wrong-version"},
    ).status_code == 409
    payload["content_version"] = "approved-test-v1"

    first = client.post("/exercise-logs", headers=headers, json={**payload, "completed": True})
    second = client.post("/exercise-logs", headers=headers, json={**payload, "completed": True})
    assert first.status_code == 201
    assert second.status_code == 201
    logs = client.get("/exercise-logs", headers=headers, params={"profile_id": profile["id"], "date": str(date.today())}).json()
    assert len(logs) == 2
    assert all(item["content_version"] == "approved-test-v1" for item in logs)


def test_exercise_log_profile_isolation(client, auth):
    owner = auth("log-owner")
    other = auth("log-other")
    profile = create_profile(client, owner)
    payload = {"profile_id": profile["id"], "date": str(date.today()), "completed": True, "content_version": "review-required-v1"}
    assert client.post("/exercise-logs", headers=other, json=payload).status_code == 404
    assert client.get("/exercise-logs", headers=other, params={"profile_id": profile["id"]}).status_code == 404
