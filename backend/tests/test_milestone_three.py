import asyncio
import base64
import shutil
import tempfile
from datetime import date, timedelta
from pathlib import Path
from tempfile import NamedTemporaryFile

import httpx
import pytest
from pydantic import ValidationError

from app.core.config import Settings
from app.schemas.voice import OutdoorParseResult
from app.services.ai_providers import OpenAICompatibleASRProvider, OpenAICompatibleLLMProvider, ProviderError
from app.services.voice_parser import parse_outdoor_text


def _profile(client, headers):
    return client.post("/profiles", headers=headers, json={"nickname": "小星星", "birth_year": 2018}).json()


@pytest.mark.parametrize(
    "text, minutes",
    [
        ("今天在公园玩了一个小时", 60), ("今天户外一小时", 60), ("今天出去半小时", 30),
        ("昨天出去30分钟", 30), ("前天在操场玩了90分钟", 90), ("今天下午四点到五点在公园", 60),
        ("今天下午四点到五点半在公园", 90), ("今天在楼下散步 20 分钟", 20), ("今天户外 45 分", 45),
        ("今天在小区玩了2小时", 120), ("今天出去 1.5 小时", 90), ("今天下午4点到5点户外", 60),
        ("今天晚上七点到八点在操场", 60), ("今天早上八点到八点半散步", 30), ("昨天在公园玩了一个半小时", 90),
        ("今天在楼下活动了10分钟", 10), ("前天户外 2 小时", 120), ("今天和孩子出去玩了40分钟", 40),
        ("今天在公园散步一小时", 60), ("今天户外活动30分钟", 30), ("今天下午三点到四点半在小区", 90),
        ("今天出去玩了 5 分钟", 5), ("昨天晚上六点到七点在公园", 60), ("前天早上九点到十点散步", 60),
        ("今天在操场跑步一个小时", 60), ("今天户外一百二十分钟", 120), ("今天在公园玩了两小时", 120),
        ("今天出去玩了 1 小时", 60), ("昨天户外半小时", 30), ("今天在楼下待了 25 分钟", 25),
        ("今天户外三小时", 180), ("今天户外四个小时", 240), ("今天户外两个半小时", 150),
        ("今天户外两小时半", 150), ("今天户外一小时三十分钟", 90), ("今天户外两小时零五分钟", 125),
        ("今天户外2小时30分", 150), ("今天户外2.5小时", 150), ("今天出去玩了三个钟头", 180),
        ("今天下午五点到六点在公园玩", 60),
    ],
)
def test_rule_parser_fixtures(text, minutes):
    result = parse_outdoor_text(text, today=date(2026, 9, 11))
    if minutes is None:
        assert result.needs_clarification
    else:
        assert result.intent == "outdoor_log"
        assert result.duration_minutes == minutes


@pytest.mark.parametrize("text", ["帮我写一篇论文", "讲个故事", "帮我写代码", "今天天气怎么样"])
def test_non_outdoor_is_unsupported(text):
    result = parse_outdoor_text(text)
    assert result.valid is False
    assert result.intent == "unsupported"


def test_missing_duration_is_clarification_without_guessing():
    result = parse_outdoor_text("今天出去玩了", today=date(2026, 9, 11))
    assert result.needs_clarification is True
    assert result.duration_minutes is None
    assert result.clarification_question == "今天大约户外活动了多久？"
    assert result.date == date(2026, 9, 11)


def test_time_range_without_outdoor_context_asks_for_clarification():
    result = parse_outdoor_text("今天下午四点到五点", today=date(2026, 9, 11))
    assert result.intent == "outdoor_log"
    assert result.needs_clarification is True
    assert result.duration_minutes is None
    assert result.clarification_question == "这段时间是户外活动吗？"


def test_location_parser_accepts_whitespace_after_zai():
    result = parse_outdoor_text("今天在  公园玩了一个小时", today=date(2026, 9, 11))
    assert result.location is None
    assert result.activity is None


def test_relative_dates():
    today = date(2026, 9, 11)
    assert parse_outdoor_text("昨天户外半小时", today=today).date == today - timedelta(days=1)
    assert parse_outdoor_text("前天户外半小时", today=today).date == today - timedelta(days=2)


def test_voice_quota_counts_only_complete_parses(client, auth):
    headers = auth()
    profile = _profile(client, headers)
    for _ in range(5):
        response = client.post("/ai/voice/parse-text", headers=headers, json={"profile_id": profile["id"], "text": "今天户外一小时"})
        assert response.status_code == 200
        assert response.json()["status"] == "parsed"
    assert client.get("/ai/quota", headers=headers).json()["remaining"] == 0
    assert client.post("/ai/voice/parse-text", headers=headers, json={"profile_id": profile["id"], "text": "今天户外一小时"}).status_code == 429


def test_voice_clarification_and_unsupported_do_not_consume(client, auth):
    headers = auth()
    profile = _profile(client, headers)
    clarification = client.post("/ai/voice/parse-text", headers=headers, json={"profile_id": profile["id"], "text": "今天出去玩了"})
    assert clarification.status_code == 200
    assert clarification.json()["status"] == "clarification"
    unsupported = client.post("/ai/voice/parse-text", headers=headers, json={"profile_id": profile["id"], "text": "帮我写一篇论文"})
    assert unsupported.status_code == 200
    assert unsupported.json()["status"] == "unsupported"
    assert client.get("/ai/quota", headers=headers).json()["used"] == 0


def test_fake_audio_pipeline_and_voice_save(client, auth):
    headers = auth()
    profile = _profile(client, headers)
    parsed = client.post(
        "/ai/voice/parse", headers=headers, data={"profile_id": str(profile["id"]), "duration_seconds": "5"},
        files={"audio": ("sample.mp3", "今天在公园玩了一个小时".encode(), "audio/mpeg")},
    )
    assert parsed.status_code == 200
    result = parsed.json()["result"]
    saved = client.post(
        "/outdoor-logs", headers=headers,
        json={"profile_id": profile["id"], "date": result["date"], "start_time": result["start_time"],
              "end_time": result["end_time"], "duration_minutes": result["duration_minutes"],
              "location_text": None, "activity_type": None, "source": "voice"},
    )
    assert saved.status_code == 201
    assert saved.json()["source"] == "voice"
    assert saved.json()["location_text"] is None
    assert saved.json()["activity_type"] is None


def test_base64_audio_pipeline_supports_call_container_json(client, auth):
    from app.api import routes

    routes._voice_last_request.clear()
    headers = auth()
    profile = _profile(client, headers)
    response = client.post(
        "/ai/voice/parse-base64",
        headers=headers,
        json={
            "profile_id": profile["id"],
            "duration_seconds": 5,
            "audio_base64": base64.b64encode("今天在公园玩了一个小时".encode()).decode(),
            "content_type": "audio/mpeg",
            "filename": "voice.mp3",
        },
    )
    assert response.status_code == 200
    assert response.json()["result"]["duration_minutes"] == 60
    assert response.json()["transcript"] == "今天在公园玩了一个小时"


def test_base64_audio_accepts_data_url_and_rejects_invalid_encoding(client, auth):
    from app.api import routes

    routes._voice_last_request.clear()
    headers = auth()
    profile = _profile(client, headers)
    encoded = base64.b64encode("今天户外一小时".encode()).decode()
    response = client.post(
        "/ai/voice/parse-base64",
        headers=headers,
        json={
            "profile_id": profile["id"],
            "duration_seconds": 5,
            "audio_base64": f"data:audio/mp4;base64,{encoded}",
        },
    )
    assert response.status_code == 200
    assert response.json()["status"] == "parsed"

    invalid = client.post(
        "/ai/voice/parse-base64",
        headers=headers,
        json={"profile_id": profile["id"], "duration_seconds": 5, "audio_base64": "not-base64!"},
    )
    assert invalid.status_code == 422


def test_audio_duration_and_text_limits(client, auth):
    headers = auth()
    profile = _profile(client, headers)
    too_long = client.post(
        "/ai/voice/parse", headers=headers, data={"profile_id": str(profile["id"]), "duration_seconds": "121"},
        files={"audio": ("sample.mp3", b"today outdoor 60 minutes", "audio/mpeg")},
    )
    assert too_long.status_code == 422
    too_long_text = client.post("/ai/voice/parse-text", headers=headers, json={"profile_id": profile["id"], "text": "户外" * 501})
    assert too_long_text.status_code == 413


@pytest.mark.parametrize("duration", ["0", "-1"])
def test_audio_non_positive_duration_is_rejected(client, auth, duration):
    headers = auth()
    profile = _profile(client, headers)
    response = client.post(
        "/ai/voice/parse",
        headers=headers,
        data={"profile_id": str(profile["id"]), "duration_seconds": duration},
        files={"audio": ("sample.mp3", b"audio", "audio/mpeg")},
    )
    assert response.status_code == 422


def test_asr_failure_does_not_consume_quota(client, auth, monkeypatch):
    from app.api import routes
    from app.services.ai_providers import ProviderError

    class FailingASR:
        async def transcribe(self, path):
            raise ProviderError("ASR 暂时不可用")

    monkeypatch.setattr(routes, "get_asr_provider", lambda name: FailingASR())
    routes._voice_last_request.clear()
    headers = auth()
    profile = _profile(client, headers)
    response = client.post(
        "/ai/voice/parse", headers=headers, data={"profile_id": str(profile["id"]), "duration_seconds": "5"},
        files={"audio": ("sample.mp3", b"audio", "audio/mpeg")},
    )
    assert response.status_code == 502
    assert client.get("/ai/quota", headers=headers).json()["used"] == 0


def test_llm_provider_failure_does_not_consume_quota(client, auth, monkeypatch):
    from app.api import routes
    from app.core.config import get_settings
    from app.services.ai_providers import ProviderError

    class FailingLLM:
        async def parse_outdoor_log(self, text, context):
            raise ProviderError("LLM 暂时不可用")

    settings = get_settings()
    monkeypatch.setattr(settings, "llm_provider", "failing")
    monkeypatch.setattr(routes, "get_llm_provider", lambda name: FailingLLM())
    headers = auth()
    profile = _profile(client, headers)
    response = client.post("/ai/voice/parse-text", headers=headers, json={"profile_id": profile["id"], "text": "今天出去玩了"})
    assert response.status_code == 502
    assert client.get("/ai/quota", headers=headers).json()["used"] == 0


def test_voice_profile_isolation(client, auth):
    owner_headers = auth("owner")
    other_headers = auth("other")
    profile = _profile(client, owner_headers)
    response = client.post("/ai/voice/parse-text", headers=other_headers, json={"profile_id": profile["id"], "text": "今天户外一小时"})
    assert response.status_code == 404


def test_parse_text_preserves_transcript_exactly(client, auth, caplog):
    headers = auth()
    profile = _profile(client, headers)
    transcript = "  今天户外一小时  "
    with caplog.at_level("INFO", logger="app.api.routes"):
        response = client.post(
            "/ai/voice/parse-text",
            headers=headers,
            json={"profile_id": profile["id"], "text": transcript},
        )
    assert response.status_code == 200
    assert response.json()["transcript"] == transcript
    rendered_logs = " ".join(record.getMessage() for record in caplog.records)
    assert transcript not in rendered_logs
    completed = next(record for record in caplog.records if getattr(record, "event", None) == "voice_parse_completed")
    assert completed.intent == "outdoor_log"
    assert completed.duration_minutes == 60
    assert completed.transcript_fingerprint


def test_llm_fallback_can_return_validated_parse(client, auth, monkeypatch):
    from app.api import routes
    from app.core.config import get_settings

    class SuccessfulLLM:
        async def parse_outdoor_log(self, text, context):
            return {
                "valid": True,
                "intent": "outdoor_log",
                "date": "2026-09-14",
                "start_time": None,
                "end_time": None,
                "duration_minutes": 40,
                "location": None,
                "activity": "户外活动",
                "needs_clarification": False,
                "clarification_question": None,
            }

    monkeypatch.setattr(get_settings(), "llm_provider", "configured")
    monkeypatch.setattr(routes, "get_llm_provider", lambda name: SuccessfulLLM())
    headers = auth()
    profile = _profile(client, headers)
    response = client.post(
        "/ai/voice/parse-text",
        headers=headers,
        json={"profile_id": profile["id"], "text": "今天出去了一阵子，按记录算四十分钟"},
    )
    assert response.status_code == 200
    assert response.json()["result"]["duration_minutes"] == 40
    assert client.get("/ai/quota", headers=headers).json()["used"] == 1


def test_structured_result_rejects_guessed_clarification_duration():
    with pytest.raises(ValidationError):
        OutdoorParseResult(
            valid=True,
            intent="outdoor_log",
            date=date(2026, 9, 14),
            duration_minutes=60,
            needs_clarification=True,
            clarification_question="活动了多久？",
        )


def test_real_providers_require_server_side_configuration():
    settings = Settings(ai_api_key=None, asr_model="", llm_model="")
    with NamedTemporaryFile(suffix=".mp3", dir=".", delete=False) as audio_file:
        audio_file.write(b"audio")
        audio_path = Path(audio_file.name)
    try:
        with pytest.raises(ProviderError, match="尚未配置"):
            asyncio.run(OpenAICompatibleASRProvider(settings).transcribe(str(audio_path)))
        with pytest.raises(ProviderError, match="尚未配置"):
            asyncio.run(OpenAICompatibleLLMProvider(settings).parse_outdoor_log("今天出去玩了", {"today": "2026-09-14"}))
    finally:
        audio_path.unlink(missing_ok=True)


def test_asr_timeout_is_dedicated_and_bounded():
    """ASR may be slower than LLM, but its deployment value remains bounded."""
    assert Settings().asr_timeout_seconds == 50
    with pytest.raises(ValidationError):
        Settings(asr_timeout_seconds=4)
    with pytest.raises(ValidationError):
        Settings(asr_timeout_seconds=121)


def test_asr_sends_siliconflow_multipart_file_and_model(monkeypatch):
    """SiliconFlow requires both fields in the multipart body.

    不使用 pytest 的 tmp_path 夹具：它会扫描共享的 pytest 临时根目录，
    在 Windows 上遇到被占用的陈旧目录时会抛 PermissionError；这里改用
    每次运行独立命名的临时目录并自行清理。
    """
    captured = {}

    async def handler(request):
        captured["content_type"] = request.headers["content-type"]
        captured["body"] = await request.aread()
        return httpx.Response(200, json={"text": "今天户外一小时"})

    transport = httpx.MockTransport(handler)
    real_client = httpx.AsyncClient

    def client_factory(*args, **kwargs):
        kwargs["transport"] = transport
        return real_client(*args, **kwargs)

    monkeypatch.setattr("app.services.ai_providers.httpx.AsyncClient", client_factory)
    settings = Settings(ai_api_key="test-key", asr_model="FunAudioLLM/SenseVoiceSmall", ai_base_url="https://api.siliconflow.cn/v1")
    workdir = Path(tempfile.mkdtemp(prefix="pytest-asr-"))
    try:
        audio_path = workdir / "sample.m4a"
        audio_path.write_bytes(b"audio")
        transcript = asyncio.run(OpenAICompatibleASRProvider(settings).transcribe(str(audio_path)))

        body = captured["body"]
        assert transcript == "今天户外一小时"
        assert "multipart/form-data" in captured["content_type"]
        assert b'name="file"' in body
        assert b'filename="sample.m4a"' in body
        assert b'Content-Type: audio/mp4' in body
        assert b'name="model"' in body
        assert b"FunAudioLLM/SenseVoiceSmall" in body
    finally:
        shutil.rmtree(workdir, ignore_errors=True)
