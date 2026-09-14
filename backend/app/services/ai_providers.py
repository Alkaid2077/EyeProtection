from __future__ import annotations

import json
import mimetypes
from abc import ABC, abstractmethod
from pathlib import Path

import httpx

from app.core.config import Settings, get_settings
from app.schemas.voice import OutdoorParseResult


class ProviderError(RuntimeError):
    """A provider failed; callers must not consume quota."""


class ASRProvider(ABC):
    @abstractmethod
    async def transcribe(self, audio_path: str) -> str:
        raise NotImplementedError


class LLMProvider(ABC):
    @abstractmethod
    async def parse_outdoor_log(self, text: str, context: dict) -> dict:
        raise NotImplementedError


class FakeASRProvider(ASRProvider):
    """Development-only provider: treats UTF-8 audio fixtures as transcript text."""

    async def transcribe(self, audio_path: str) -> str:
        try:
            text = Path(audio_path).read_bytes().decode("utf-8").strip()
        except (OSError, UnicodeDecodeError) as exc:
            raise ProviderError("开发 ASR 无法读取音频样本") from exc
        if not text:
            raise ProviderError("没有听清，请再说一次")
        return text


class FakeLLMProvider(LLMProvider):
    async def parse_outdoor_log(self, text: str, context: dict) -> dict:
        # Keep dev behavior deterministic while exercising the same strict fallback boundary.
        from app.services.voice_parser import parse_outdoor_text

        return parse_outdoor_text(text).model_dump(mode="json")


class OpenAICompatibleASRProvider(ASRProvider):
    def __init__(self, settings: Settings):
        self.settings = settings

    async def transcribe(self, audio_path: str) -> str:
        api_key = self.settings.ai_api_key.get_secret_value() if self.settings.ai_api_key else ""
        if not api_key or not self.settings.asr_model:
            raise ProviderError("ASR 服务尚未配置")
        path = Path(audio_path)
        content_type = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        try:
            async with httpx.AsyncClient(
                base_url=self.settings.ai_base_url.rstrip("/"),
                timeout=self.settings.ai_timeout_seconds,
                headers={"Authorization": f"Bearer {api_key}"},
            ) as client:
                with path.open("rb") as source:
                    response = await client.post(
                        "/audio/transcriptions",
                        data={"model": self.settings.asr_model},
                        files={"file": (path.name, source, content_type)},
                    )
                response.raise_for_status()
                text = response.json().get("text", "").strip()
        except (OSError, httpx.HTTPError, ValueError, AttributeError) as exc:
            raise ProviderError("语音识别服务暂不可用，请稍后再试") from exc
        if not text:
            raise ProviderError("没有听清，请再说一次")
        return text


class OpenAICompatibleLLMProvider(LLMProvider):
    def __init__(self, settings: Settings):
        self.settings = settings

    async def parse_outdoor_log(self, text: str, context: dict) -> dict:
        api_key = self.settings.ai_api_key.get_secret_value() if self.settings.ai_api_key else ""
        if not api_key or not self.settings.llm_model:
            raise ProviderError("AI 解析服务尚未配置")
        schema = OutdoorParseResult.model_json_schema()
        system_prompt = (
            "你只解析儿童户外活动记录，不进行通用聊天、医疗诊断或统计计算。"
            "只返回符合给定 JSON Schema 的对象。缺少时长时必须 needs_clarification=true，"
            "一次只问一个必要问题，绝不能猜测数字。与户外记录无关时返回 unsupported。"
        )
        payload = {
            "model": self.settings.llm_model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": json.dumps({"text": text, "context": context}, ensure_ascii=False)},
            ],
            "max_tokens": self.settings.llm_max_output_tokens,
            "response_format": {
                "type": "json_schema",
                "json_schema": {"name": "outdoor_parse_result", "strict": True, "schema": schema},
            },
        }
        try:
            async with httpx.AsyncClient(
                base_url=self.settings.ai_base_url.rstrip("/"),
                timeout=self.settings.ai_timeout_seconds,
                headers={"Authorization": f"Bearer {api_key}"},
            ) as client:
                response = await client.post("/chat/completions", json=payload)
                response.raise_for_status()
                content = response.json()["choices"][0]["message"]["content"]
                parsed = json.loads(content)
                return OutdoorParseResult.model_validate(parsed).model_dump(mode="json")
        except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError, json.JSONDecodeError) as exc:
            raise ProviderError("AI 解析服务暂不可用，请稍后再试") from exc


def get_asr_provider(name: str) -> ASRProvider:
    if name == "fake":
        return FakeASRProvider()
    if name == "openai_compatible":
        return OpenAICompatibleASRProvider(get_settings())
    raise ProviderError(f"未配置 ASR provider: {name}")


def get_llm_provider(name: str) -> LLMProvider:
    if name == "fake":
        return FakeLLMProvider()
    if name == "openai_compatible":
        return OpenAICompatibleLLMProvider(get_settings())
    raise ProviderError(f"未配置 LLM provider: {name}")
