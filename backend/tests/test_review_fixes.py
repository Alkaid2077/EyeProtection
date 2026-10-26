"""Regression tests for the 2026-10-26 backend review fixes.

Covers: missing-auth 401, nickname normalization, auto_plan idempotency,
outdoor-log PATCH consistency, eye-care race fallback, Shanghai-day helpers,
and birth-year/birth-date consistency on update.
"""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest
from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError

from app.core.timeutil import shanghai_now, shanghai_today
from app.schemas.api import EyeCareLogCreate, OutdoorLogUpdate, ProfileUpdate


def _profile(client, headers, **extra):
    payload = {"nickname": "小星星", "birth_year": 2018, **extra}
    response = client.post("/profiles", headers=headers, json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def test_missing_authorization_returns_401(client):
    response = client.get("/profiles")
    assert response.status_code == 401


def test_profile_nickname_whitespace_only_is_rejected(client, auth):
    headers = auth()
    response = client.post(
        "/profiles",
        headers=headers,
        json={"nickname": "   ", "birth_year": 2018},
    )
    assert response.status_code == 422


def test_profile_nickname_is_stored_trimmed(client, auth):
    headers = auth()
    profile = _profile(client, headers, nickname="  小太阳  ")
    assert profile["nickname"] == "小太阳"


def test_auto_plan_duplicate_post_returns_the_same_log(client, auth):
    headers = auth()
    profile = _profile(client, headers)
    payload = {
        "profile_id": profile["id"],
        "date": "2026-10-26",
        "start_time": "17:00",
        "end_time": "17:30",
        "duration_minutes": 30,
        "source": "auto_plan",
    }
    first = client.post("/outdoor-logs", headers=headers, json=payload)
    second = client.post("/outdoor-logs", headers=headers, json=payload)
    assert first.status_code == 201
    assert second.status_code == 201
    assert first.json()["id"] == second.json()["id"]
    logs = client.get("/outdoor-logs", headers=headers, params={"profile_id": profile["id"], "date": "2026-10-26"}).json()
    assert len(logs) == 1


def test_manual_duplicate_log_still_allowed(client, auth):
    """Manual logs are not deduped; only fixed-slot auto_plan retries are."""
    headers = auth()
    profile = _profile(client, headers)
    payload = {
        "profile_id": profile["id"],
        "date": "2026-10-26",
        "start_time": "17:00",
        "end_time": "17:30",
        "duration_minutes": 30,
        "source": "manual",
    }
    assert client.post("/outdoor-logs", headers=headers, json=payload).status_code == 201
    assert client.post("/outdoor-logs", headers=headers, json=payload).status_code == 201


def _timed_log(client, headers, profile_id):
    response = client.post(
        "/outdoor-logs",
        headers=headers,
        json={
            "profile_id": profile_id,
            "date": "2026-10-26",
            "start_time": "17:00",
            "end_time": "17:30",
            "duration_minutes": 30,
            "source": "manual",
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_patch_outdoor_log_duration_mismatch_is_rejected(client, auth):
    headers = auth()
    profile = _profile(client, headers)
    log = _timed_log(client, headers, profile["id"])
    response = client.patch(
        f"/outdoor-logs/{log['id']}",
        headers=headers,
        json={"duration_minutes": 45},
    )
    assert response.status_code == 422


def test_patch_outdoor_log_reversed_partial_time_is_rejected(client, auth):
    headers = auth()
    profile = _profile(client, headers)
    log = _timed_log(client, headers, profile["id"])
    response = client.patch(
        f"/outdoor-logs/{log['id']}",
        headers=headers,
        json={"start_time": "18:00"},
    )
    assert response.status_code == 422


def test_patch_outdoor_log_clearing_times_keeps_duration(client, auth):
    headers = auth()
    profile = _profile(client, headers)
    log = _timed_log(client, headers, profile["id"])
    response = client.patch(
        f"/outdoor-logs/{log['id']}",
        headers=headers,
        json={"start_time": None, "end_time": None},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["start_time"] is None
    assert body["end_time"] is None
    assert body["duration_minutes"] == 30


def test_patch_outdoor_log_consistent_full_update_succeeds(client, auth):
    headers = auth()
    profile = _profile(client, headers)
    log = _timed_log(client, headers, profile["id"])
    response = client.patch(
        f"/outdoor-logs/{log['id']}",
        headers=headers,
        json={"start_time": "17:00", "end_time": "17:45", "duration_minutes": 45},
    )
    assert response.status_code == 200, response.text
    assert response.json()["duration_minutes"] == 45


def test_profile_update_birth_year_date_mismatch_is_rejected(client, auth):
    headers = auth()
    profile = _profile(client, headers)
    response = client.patch(
        f"/profiles/{profile['id']}",
        headers=headers,
        json={"birth_year": 2018, "birth_date": "2019-01-01"},
    )
    assert response.status_code == 422


def test_shanghai_helpers_use_utc_plus_eight():
    assert shanghai_now().utcoffset() == timedelta(hours=8)
    expected = (datetime.now(tz=UTC) + timedelta(hours=8)).date()
    assert shanghai_today() == expected


def test_eye_care_race_integrity_falls_back_to_existing(monkeypatch):
    from app.api import routes

    monkeypatch.setattr(routes, "owned_profile", lambda db, profile_id, user_id: SimpleNamespace(id=profile_id))

    existing = SimpleNamespace(id=99, profile_id=1, task_key="outdoor_20min", date="2026-10-26")
    calls = {"scalar": 0, "commit": 0, "rollback": 0}

    class FakeDb:
        def scalar(self, _query):
            calls["scalar"] += 1
            # Pre-fetch misses (race), post-rollback refetch finds the row.
            return existing if calls["scalar"] > 1 else None

        def add(self, _obj):
            pass

        def commit(self):
            calls["commit"] += 1
            raise IntegrityError("duplicate", None, Exception("uq"))

        def rollback(self):
            calls["rollback"] += 1

        def refresh(self, _obj):
            pass

    payload = EyeCareLogCreate(profile_id=1, date="2026-10-26", task_key="outdoor_20min")
    user = SimpleNamespace(id=1)
    result = routes.create_eye_care_log(payload, user, FakeDb())
    assert result is existing
    assert calls["commit"] == 1
    assert calls["rollback"] == 1


def test_schema_invariants_remain_aligned():
    # OutdoorLogUpdate must still accept partial duration-only payloads at
    # the schema layer (consistency is enforced against stored data in route).
    assert OutdoorLogUpdate(duration_minutes=45).duration_minutes == 45
    # ProfileUpdate rejects explicit null on optional fields.
    with pytest.raises(ValidationError):
        ProfileUpdate(nickname=None)
