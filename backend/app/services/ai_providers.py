from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import importlib
import json
import logging
import mimetypes
import os
import time
import uuid
from abc import ABC, abstractmethod
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Any

import httpx

from app.core.config import Settings, get_settings
from app.schemas.voice import OutdoorParseResult
from app.services.http_transport import outbound_ssl_context

try:
    edge_tts: Any = importlib.import_module("edge_tts")
except ImportError:  # Keep ASR/LLM usable when the optional TTS dependency is absent.
    edge_tts = None

logger = logging.getLogger(__name__)


class ProviderError(RuntimeError):
    """A provider failed; callers must not consume quota."""

    def __init__(
        self,
        message: str,
        *,
        upstream_status: int | None = None,
        trace_id: str | None = None,
        error_code: str | None = None,
    ):
        super().__init__(message)
        self.upstream_status = upstream_status
        self.trace_id = trace_id
        self.error_code = error_code


class ASRProvider(ABC):
    @abstractmethod
    async def transcribe(self, audio_path: str) -> str:
        raise NotImplementedError


class LLMProvider(ABC):
    @abstractmethod
    async def parse_outdoor_log(self, text: str, context: dict) -> dict:
        raise NotImplementedError

    async def generate_report(self, metrics: dict) -> str:
        raise ProviderError("报告解读服务尚未配置")


class TTSProvider(ABC):
    @abstractmethod
    async def synthesize(self, text: str) -> tuple[bytes, str]:
        """Return encoded audio bytes and its media type."""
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

    async def generate_report(self, metrics: dict) -> str:
        period_label = "本周" if metrics.get("period_type") == "week" else "本月"
        total = int(metrics.get("outdoor_total_minutes", 0))
        goals = int(metrics.get("goal_days", 0))
        checkins = int(metrics.get("checkin_days", 0))
        if total == 0:
            return f"{period_label}还没有户外记录，可以从一次轻松的户外活动开始。"
        return f"{period_label}共记录 {total} 分钟户外活动，其中 {goals} 天达到每日目标，{checkins} 天获得有效打卡。"


class FakeTTSProvider(TTSProvider):
    async def synthesize(self, text: str) -> tuple[bytes, str]:
        raise ProviderError("报告语音服务尚未配置")


class OpenAICompatibleASRProvider(ASRProvider):
    def __init__(self, settings: Settings):
        self.settings = settings

    async def transcribe(self, audio_path: str) -> str:
        api_key = self.settings.ai_api_key.get_secret_value() if self.settings.ai_api_key else ""
        if not api_key or not self.settings.asr_model:
            raise ProviderError("ASR 服务尚未配置")
        path = Path(audio_path)
        content_type = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        trace_id = uuid.uuid4().hex[:16]
        response = None
        try:
            audio_bytes = path.stat().st_size
        except OSError:
            audio_bytes = None
        logger.info(
            "asr_request_started",
            extra={
                "event": "asr_request_started",
                "trace_id": trace_id,
                "bytes": audio_bytes,
                "suffix": path.suffix[:10],
                "content_type": content_type,
            },
        )
        try:
            async with httpx.AsyncClient(
                base_url=self.settings.ai_base_url.rstrip("/"),
                timeout=self.settings.asr_timeout_seconds,
                headers={"Authorization": f"Bearer {api_key}"},
                verify=outbound_ssl_context(),
            ) as client:
                with path.open("rb") as source:
                    response = await client.post(
                        "/audio/transcriptions",
                        files={
                            "file": (path.name, source, content_type),
                            # SiliconFlow's multipart endpoint expects model as
                            # a multipart field alongside file.
                            "model": (None, self.settings.asr_model),
                        },
                    )
                response.raise_for_status()
                text = response.json().get("text", "").strip()
        except (OSError, httpx.HTTPError, ValueError, AttributeError) as exc:
            error_code = f"http_{response.status_code}" if response is not None and response.status_code >= 400 else type(exc).__name__
            logger.warning(
                "asr_request_failed",
                extra={
                    "event": "asr_request_failed",
                    "trace_id": trace_id,
                    "error_code": error_code,
                    "upstream_status": response.status_code if response is not None else None,
                },
            )
            raise ProviderError(
                "语音识别服务暂不可用，请稍后再试",
                upstream_status=response.status_code if response is not None else None,
                trace_id=trace_id,
                error_code=error_code,
            ) from exc
        if not text:
            logger.warning("asr_empty_transcript", extra={"event": "asr_empty_transcript", "trace_id": trace_id, "error_code": "empty_text"})
            raise ProviderError("没有听清，请再说一次", trace_id=trace_id, error_code="empty_text")
        logger.info(
            "asr_request_completed",
            extra={
                "event": "asr_request_completed",
                "trace_id": trace_id,
                "upstream_status": response.status_code if response is not None else None,
                "transcript_length": len(text),
            },
        )
        return text


class TencentCloudASRProvider(ASRProvider):
    """Tencent Cloud sentence recognition (个人实名每月免费 5000 次).

    Implements the TC3-HMAC-SHA256 signature over raw HTTPS so no extra SDK
    dependency is needed. WeChat recorder produces 16 kHz mono MP3 which the
    API accepts directly (VoiceFormat=mp3).
    """

    ENDPOINT = "asr.tencentcloudapi.com"
    SERVICE = "asr"
    VERSION = "2019-06-14"
    ACTION = "SentenceRecognition"

    # 微信录音常见后缀 -> 腾讯云 VoiceFormat
    _VOICE_FORMATS = {
        ".mp3": "mp3",
        ".wav": "wav",
        ".aac": "aac",
        ".m4a": "m4a",
        ".amr": "amr",
        ".flac": "flac",
        ".opus": "opus",
        ".silk": "silk",
    }

    def __init__(self, settings: Settings):
        self.settings = settings

    def _credentials(self) -> tuple[str, str]:
        secret_id = (self.settings.tencent_secret_id or "").strip()
        secret_key = (
            self.settings.tencent_secret_key.get_secret_value().strip()
            if self.settings.tencent_secret_key
            else ""
        )
        if not secret_id or not secret_key:
            raise ProviderError("腾讯云语音识别尚未配置(缺少 SecretId/SecretKey)")
        return secret_id, secret_key

    @staticmethod
    def _hmac_sha256(key: bytes, message: str) -> bytes:
        return hmac.new(key, message.encode("utf-8"), hashlib.sha256).digest()

    def _headers(self, payload: bytes, secret_id: str, secret_key: str) -> dict[str, str]:
        timestamp = int(time.time())
        date = time.strftime("%Y-%m-%d", time.gmtime(timestamp))
        service = self.SERVICE
        host = self.ENDPOINT
        action_lower = self.ACTION.lower()

        canonical_headers = (
            f"content-type:application/json; charset=utf-8\n"
            f"host:{host}\n"
            f"x-tc-action:{action_lower}\n"
        )
        signed_headers = "content-type;host;x-tc-action"
        hashed_payload = hashlib.sha256(payload).hexdigest()
        canonical_request = "\n".join(
            ["POST", "/", "", canonical_headers, signed_headers, hashed_payload]
        )
        credential_scope = f"{date}/{service}/tc3_request"
        string_to_sign = "\n".join(
            [
                "TC3-HMAC-SHA256",
                str(timestamp),
                credential_scope,
                hashlib.sha256(canonical_request.encode("utf-8")).hexdigest(),
            ]
        )
        secret_date = self._hmac_sha256(("TC3" + secret_key).encode("utf-8"), date)
        secret_service = self._hmac_sha256(secret_date, service)
        secret_signing = self._hmac_sha256(secret_service, "tc3_request")
        signature = hmac.new(
            secret_signing, string_to_sign.encode("utf-8"), hashlib.sha256
        ).hexdigest()

        return {
            "Authorization": (
                f"TC3-HMAC-SHA256 Credential={secret_id}/{credential_scope}, "
                f"SignedHeaders={signed_headers}, Signature={signature}"
            ),
            "Content-Type": "application/json; charset=utf-8",
            "Host": host,
            "X-TC-Action": self.ACTION,
            "X-TC-Timestamp": str(timestamp),
            "X-TC-Version": self.VERSION,
            "X-TC-Region": self.settings.tencent_asr_region,
        }

    async def transcribe(self, audio_path: str) -> str:
        secret_id, secret_key = self._credentials()
        path = Path(audio_path)
        trace_id = uuid.uuid4().hex[:16]
        try:
            data = path.read_bytes()
        except OSError as exc:
            raise ProviderError("语音识别无法读取录音文件") from exc
        if not data:
            raise ProviderError("没有听清，请再说一次")

        voice_format = self._VOICE_FORMATS.get(path.suffix[:10].lower(), "mp3")
        payload = json.dumps(
            {
                "ProjectId": 0,
                "SubServiceType": 2,
                "EngSerViceType": "16k_zh",
                "SourceType": 1,
                "VoiceFormat": voice_format,
                "Data": base64.b64encode(data).decode("ascii"),
                "DataLen": len(data),
                # 腾讯云 SentenceRecognition 没有 VoiceId 字段, 会报
                # UnknownParameter; 用可选的 UsrAudioKey 标识一次请求。
                "UsrAudioKey": uuid.uuid4().hex,
            },
            separators=(",", ":"),
        ).encode("utf-8")
        headers = self._headers(payload, secret_id, secret_key)

        logger.info(
            "asr_request_started",
            extra={
                "event": "asr_request_started",
                "trace_id": trace_id,
                "bytes": len(data),
                "suffix": path.suffix[:10],
                "voice_format": voice_format,
            },
        )
        response = None
        try:
            async with httpx.AsyncClient(
                timeout=self.settings.asr_timeout_seconds,
                verify=outbound_ssl_context(),
            ) as client:
                response = await client.post(
                    f"https://{self.ENDPOINT}/",
                    content=payload,
                    headers=headers,
                )
                response.raise_for_status()
                body = response.json()
                error = (body.get("Response") or {}).get("Error")
                if error:
                    code = error.get("Code", "TencentError")
                    logger.warning(
                        "asr_request_failed",
                        extra={
                            "event": "asr_request_failed",
                            "trace_id": trace_id,
                            "error_code": code,
                            "upstream_status": response.status_code,
                        },
                    )
                    raise ProviderError(
                        f"语音识别失败({code})",
                        upstream_status=response.status_code,
                        trace_id=trace_id,
                        error_code=code,
                    )
                text = (body.get("Response") or {}).get("Result", "").strip()
        except ProviderError:
            raise
        except (OSError, httpx.HTTPError, ValueError, AttributeError) as exc:
            error_code = f"http_{response.status_code}" if response is not None and response.status_code >= 400 else type(exc).__name__
            logger.warning(
                "asr_request_failed",
                extra={
                    "event": "asr_request_failed",
                    "trace_id": trace_id,
                    "error_code": error_code,
                    "upstream_status": response.status_code if response is not None else None,
                },
            )
            raise ProviderError(
                "语音识别服务暂不可用，请稍后再试",
                upstream_status=response.status_code if response is not None else None,
                trace_id=trace_id,
                error_code=error_code,
            ) from exc
        if not text:
            logger.warning("asr_empty_transcript", extra={"event": "asr_empty_transcript", "trace_id": trace_id, "error_code": "empty_text"})
            raise ProviderError("没有听清，请再说一次", trace_id=trace_id, error_code="empty_text")
        logger.info(
            "asr_request_completed",
            extra={
                "event": "asr_request_completed",
                "trace_id": trace_id,
                "upstream_status": response.status_code if response is not None else None,
                "transcript_length": len(text),
            },
        )
        return text


class OpenAICompatibleLLMProvider(LLMProvider):
    def __init__(self, settings: Settings):
        self.settings = settings

    async def parse_outdoor_log(self, text: str, context: dict) -> dict:
        api_key = self.settings.ai_api_key.get_secret_value() if self.settings.ai_api_key else ""
        if not api_key or not self.settings.llm_model:
            raise ProviderError("智能解析服务尚未配置")
        schema = OutdoorParseResult.model_json_schema()
        system_prompt = (
            "你只从儿童户外活动语音中提取 duration_minutes（分钟），不进行通用聊天、医疗诊断或统计计算。"
            "地点、活动名称、起止时间都是可选历史字段，必须忽略地点且不得作为成功条件；没有可靠时长就澄清。"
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
                verify=outbound_ssl_context(),
            ) as client:
                response = await client.post("/chat/completions", json=payload)
                response.raise_for_status()
                content = response.json()["choices"][0]["message"]["content"]
                parsed = json.loads(content)
                return OutdoorParseResult.model_validate(parsed).model_dump(mode="json")
        except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError, json.JSONDecodeError) as exc:
            raise ProviderError("智能解析服务暂不可用，请稍后再试") from exc

    async def generate_report(self, metrics: dict) -> str:
        api_key = self.settings.ai_api_key.get_secret_value() if self.settings.ai_api_key else ""
        if not api_key or not self.settings.llm_model:
            raise ProviderError("报告解读服务尚未配置")
        system_prompt = (
            "你只负责解释已经计算好的儿童户外行为统计。只根据输入数字写不超过两句的中性中文。"
            "不得重算、修改或补充数字，不得诊断近视，不得建立因果关系，不得生成医疗建议。"
            "开头必须按输入数据中的 period_type 字段称呼周期：period_type 为 week 时说\"本周\"，"
            "为 month 时说\"本月\"；不得把月度数据说成本周，也不要使用\"这段时间\"等模糊说法。"
        )
        payload = {
            "model": self.settings.llm_model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": json.dumps(metrics, ensure_ascii=False)},
            ],
            "max_tokens": min(self.settings.llm_max_output_tokens, 180),
        }
        try:
            async with httpx.AsyncClient(
                base_url=self.settings.ai_base_url.rstrip("/"),
                timeout=self.settings.ai_timeout_seconds,
                headers={"Authorization": f"Bearer {api_key}"},
                verify=outbound_ssl_context(),
            ) as client:
                response = await client.post("/chat/completions", json=payload)
                response.raise_for_status()
                content = response.json()["choices"][0]["message"]["content"]
                if not isinstance(content, str) or not content.strip():
                    raise ValueError("empty report")
                return content.strip()
        except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError, json.JSONDecodeError) as exc:
            raise ProviderError("报告解读服务暂不可用") from exc


class OpenAICompatibleTTSProvider(TTSProvider):
    def __init__(self, settings: Settings):
        self.settings = settings

    async def synthesize(self, text: str) -> tuple[bytes, str]:
        api_key = self.settings.ai_api_key.get_secret_value() if self.settings.ai_api_key else ""
        if not api_key or not self.settings.tts_model or not self.settings.tts_voice:
            raise ProviderError("报告语音服务尚未配置")
        try:
            async with httpx.AsyncClient(
                base_url=self.settings.ai_base_url.rstrip("/"),
                timeout=self.settings.ai_timeout_seconds,
                headers={"Authorization": f"Bearer {api_key}"},
                verify=outbound_ssl_context(),
            ) as client:
                response = await client.post(
                    "/audio/speech",
                    json={
                        "model": self.settings.tts_model,
                        "voice": self.settings.tts_voice,
                        "input": text,
                        "response_format": "mp3",
                    },
                )
                response.raise_for_status()
        except httpx.HTTPStatusError as exc:
            status = exc.response.status_code
            try:
                detail = exc.response.json().get("message") or exc.response.text[:120]
            except Exception:
                detail = exc.response.text[:120]
            raise ProviderError(f"报告语音服务请求失败(HTTP {status}: {detail})") from exc
        except httpx.HTTPError as exc:
            raise ProviderError(f"报告语音服务暂不可用({type(exc).__name__})") from exc
        if not response.content:
            raise ProviderError("报告语音服务返回空音频")
        media_type = response.headers.get("content-type", "audio/mpeg").split(";", 1)[0]
        return response.content, media_type if media_type.startswith("audio/") else "audio/mpeg"


class EdgeTTSProvider(TTSProvider):
    """Free Microsoft Edge neural TTS provider.

    ``edge-tts`` writes an MP3 file through its async ``Communicate.save`` API.
    The file is kept only for the duration of this request; callers receive
    private response bytes and no user text/audio is persisted by this layer.
    """

    DEFAULT_VOICE = "zh-CN-XiaoxiaoNeural"

    def __init__(self, settings: Settings):
        self.settings = settings

    async def synthesize(self, text: str) -> tuple[bytes, str]:
        content = text.strip()
        if not content:
            raise ProviderError("报告语音内容为空")
        if edge_tts is None:
            raise ProviderError("报告语音服务尚未安装，请安装 edge-tts")

        voice = self.settings.tts_voice.strip() or self.DEFAULT_VOICE
        timeout = self.settings.tts_timeout_seconds
        max_retries = self.settings.tts_max_retries
        last_error: Exception | None = None

        for attempt in range(1, max_retries + 1):
            temporary_path: str | None = None
            try:
                with NamedTemporaryFile(prefix="huyanxia-tts-", suffix=".mp3", delete=False) as temporary:
                    temporary_path = temporary.name
                communicator = edge_tts.Communicate(content, voice=voice)
                await asyncio.wait_for(communicator.save(temporary_path), timeout=timeout)
                audio = Path(temporary_path).read_bytes()
                if audio:
                    if attempt > 1:
                        logger.info("tts_succeeded_on_retry", extra={"event": "tts_succeeded_on_retry", "attempt": attempt})
                    return audio, "audio/mpeg"
                last_error = RuntimeError("empty_audio")
            except TimeoutError as exc:
                last_error = exc
                logger.warning(
                    "tts_timeout",
                    extra={
                        "event": "tts_timeout",
                        "attempt": attempt,
                        "timeout_seconds": timeout,
                        "text_length": len(content),
                    },
                )
            except Exception as exc:
                last_error = exc
                logger.warning(
                    "tts_attempt_failed",
                    extra={
                        "event": "tts_attempt_failed",
                        "attempt": attempt,
                        "error_type": type(exc).__name__,
                        "error_message": str(exc),
                    },
                )
            finally:
                if temporary_path:
                    try:
                        os.unlink(temporary_path)
                    except OSError:
                        pass

        logger.error(
            "tts_all_attempts_failed",
            extra={
                "event": "tts_all_attempts_failed",
                "attempts": max_retries,
                "final_error_type": type(last_error).__name__ if last_error else "unknown",
                "final_error_message": str(last_error) if last_error else "unknown",
            },
        )
        raise ProviderError(f"语音合成失败(已重试{max_retries}次): {type(last_error).__name__ if last_error else 'unknown'}")


def get_asr_provider(name: str) -> ASRProvider:
    if name == "fake":
        return FakeASRProvider()
    if name == "openai_compatible":
        return OpenAICompatibleASRProvider(get_settings())
    if name == "tencent":
        return TencentCloudASRProvider(get_settings())
    raise ProviderError(f"未配置 ASR provider: {name}")


def get_llm_provider(name: str) -> LLMProvider:
    if name == "fake":
        return FakeLLMProvider()
    if name == "openai_compatible":
        return OpenAICompatibleLLMProvider(get_settings())
    raise ProviderError(f"未配置 LLM provider: {name}")


def get_tts_provider(name: str) -> TTSProvider:
    if name == "fake":
        return FakeTTSProvider()
    if name == "openai_compatible":
        return OpenAICompatibleTTSProvider(get_settings())
    if name == "edge_tts":
        return EdgeTTSProvider(get_settings())
    raise ProviderError(f"未配置 TTS provider: {name}")


async def synthesize_with_fallback(text: str) -> tuple[bytes, str]:
    """Try every usable TTS provider: configured primary first, then fallbacks.

    A single misconfigured or unreachable provider must not disable report
    audio, so all installable/configurable providers are attempted in order.
    """
    settings = get_settings()
    candidates = [settings.tts_provider]
    if "edge_tts" not in candidates and edge_tts is not None:
        candidates.append("edge_tts")
    if "openai_compatible" not in candidates and settings.ai_api_key and settings.tts_model:
        candidates.append("openai_compatible")

    errors: list[str] = []
    for name in candidates:
        try:
            provider = get_tts_provider(name)
            audio, media_type = await provider.synthesize(text)
            if name != settings.tts_provider:
                logger.info("tts_fallback_succeeded", extra={"event": "tts_fallback_succeeded", "provider": name})
            return audio, media_type
        except ProviderError as exc:
            errors.append(f"{name}: {exc}")
            logger.warning("tts_provider_failed", extra={"event": "tts_provider_failed", "provider": name, "error": str(exc)})
        except Exception as exc:
            errors.append(f"{name}: {type(exc).__name__}")
            logger.warning("tts_provider_unexpected_error", extra={"event": "tts_provider_unexpected_error", "provider": name, "error_type": type(exc).__name__})

    raise ProviderError(f"所有语音服务均不可用: {'; '.join(errors)}")
