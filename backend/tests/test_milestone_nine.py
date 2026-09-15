from app.services.ai_providers import TTSProvider


class StubTTSProvider(TTSProvider):
    async def synthesize(self, text: str) -> tuple[bytes, str]:
        assert text
        return b"test-audio", "audio/mpeg"


def _profile(client, headers, nickname="小星星"):
    response = client.post("/profiles", headers=headers, json={"nickname": nickname, "birth_year": 2018})
    assert response.status_code == 201
    return response.json()


def test_knowledge_cards_remain_fixed_review_gated_placeholders(client, auth):
    response = client.get("/knowledge-cards", headers=auth("knowledge-owner"))
    assert response.status_code == 200
    cards = response.json()
    assert len(cards) == 3
    assert all(card["ready"] is False for card in cards)
    assert all(card["audio_url"] is None and card["audio_status"] == "unavailable" for card in cards)
    assert all(card["content_version"] == "review-required-v1" for card in cards)
    assert all("尚未配置" in card["summary"] for card in cards)


def test_report_audio_unconfigured_provider_degrades_without_affecting_text_report(client, auth):
    headers = auth("tts-unconfigured")
    profile = _profile(client, headers)
    audio = client.get(
        "/reports/weekly/audio",
        headers=headers,
        params={"profile_id": profile["id"], "date": "2026-09-15"},
    )
    assert audio.status_code == 503
    assert "尚未配置" in audio.json()["detail"]
    text = client.get(
        "/reports/weekly",
        headers=headers,
        params={"profile_id": profile["id"], "date": "2026-09-15"},
    )
    assert text.status_code == 200
    assert text.json()["interpretation"]


def test_report_audio_success_uses_server_provider_and_private_no_store(client, auth, monkeypatch):
    headers = auth("tts-success")
    profile = _profile(client, headers)
    monkeypatch.setattr("app.api.routes.get_tts_provider", lambda _name: StubTTSProvider())
    response = client.get(
        "/reports/monthly/audio",
        headers=headers,
        params={"profile_id": profile["id"], "date": "2026-09-15"},
    )
    assert response.status_code == 200
    assert response.content == b"test-audio"
    assert response.headers["content-type"].startswith("audio/mpeg")
    assert response.headers["cache-control"] == "private, no-store"


def test_report_audio_keeps_profile_isolation(client, auth, monkeypatch):
    owner = auth("tts-owner")
    other = auth("tts-other")
    profile = _profile(client, owner)
    monkeypatch.setattr("app.api.routes.get_tts_provider", lambda _name: StubTTSProvider())
    response = client.get(
        "/reports/weekly/audio",
        headers=other,
        params={"profile_id": profile["id"], "date": "2026-09-15"},
    )
    assert response.status_code == 404
