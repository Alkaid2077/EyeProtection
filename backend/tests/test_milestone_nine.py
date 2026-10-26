import asyncio
import base64
from pathlib import Path
from types import SimpleNamespace

from app.core.config import Settings
from app.services import ai_providers
from app.services.ai_providers import EdgeTTSProvider, TTSProvider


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


def test_report_audio_unconfigured_provider_degrades_without_affecting_text_report(client, auth, monkeypatch):
    # 断网环境下 edge_tts 兜底会被尝试；这里显式摘掉可选依赖，只保留
    # 未配置的 fake provider，验证音频接口 503 而文本报告不受影响。
    monkeypatch.setattr(ai_providers, "edge_tts", None)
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
    # synthesize_with_fallback 在 ai_providers 模块内解析 provider，
    # 必须 patch 该模块级函数 stub 才能生效。
    monkeypatch.setattr(ai_providers, "get_tts_provider", lambda _name: StubTTSProvider())
    response = client.get(
        "/reports/monthly/audio",
        headers=headers,
        params={"profile_id": profile["id"], "date": "2026-09-15"},
    )
    assert response.status_code == 200
    assert response.content == b"test-audio"
    assert response.headers["content-type"].startswith("audio/mpeg")
    assert response.headers["cache-control"] == "private, no-store"


def test_report_audio_base64_returns_json_for_call_container(client, auth, monkeypatch):
    headers = auth("tts-json")
    profile = _profile(client, headers)
    monkeypatch.setattr(ai_providers, "get_tts_provider", lambda _name: StubTTSProvider())
    response = client.get(
        "/reports/weekly/audio-base64",
        headers=headers,
        params={"profile_id": profile["id"], "date": "2026-09-15"},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["content_type"] == "audio/mpeg"
    assert base64.b64decode(body["audio_base64"]) == b"test-audio"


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


def test_edge_tts_generates_mp3_bytes_without_network(monkeypatch):
    calls = {}

    class FakeCommunicate:
        def __init__(self, text, voice):
            calls["text"] = text
            calls["voice"] = voice

        async def save(self, path):
            Path(path).write_bytes(b"ID3\x04\x00mock-mp3")

    monkeypatch.setattr(ai_providers, "edge_tts", SimpleNamespace(Communicate=FakeCommunicate))
    audio, media_type = asyncio.run(
        EdgeTTSProvider(Settings(tts_voice="", tts_model="")).synthesize("  本周户外活动不错。  ")
    )

    assert audio.startswith(b"ID3")
    assert len(audio) > 3
    assert media_type == "audio/mpeg"
    assert calls == {"text": "本周户外活动不错。", "voice": "zh-CN-XiaoxiaoNeural"}
