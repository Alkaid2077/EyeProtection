from datetime import date

from app.core.config import get_settings
from app.services import reports


def test_report_ai_is_disabled_by_default_and_does_not_call_llm(client, auth, monkeypatch):
    headers = auth("report-template")
    profile = client.post("/profiles", headers=headers, json={"nickname": "小星星", "birth_year": 2018}).json()
    client.post(
        "/outdoor-logs",
        headers=headers,
        json={"profile_id": profile["id"], "date": date.today().isoformat(), "duration_minutes": 30},
    )
    get_settings.cache_clear()

    def unexpected_llm(_name):
        raise AssertionError("LLM should not be called when REPORT_AI_ENABLED=false")

    monkeypatch.setattr(reports, "get_llm_provider", unexpected_llm)
    response = client.get("/reports/weekly", headers=headers, params={"profile_id": profile["id"]})
    assert response.status_code == 200
    assert response.json()["interpretation_source"] == "template"
