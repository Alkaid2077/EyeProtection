from functools import lru_cache

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_env: str = "development"
    dev_auth_enabled: bool = True
    database_url: str = "sqlite:///./huyanxia_dev.db"
    cors_origins: str = ""
    asr_provider: str = "fake"
    llm_provider: str = "fake"
    report_ai_enabled: bool = False
    tts_provider: str = "edge_tts"
    # Tencent Cloud ASR (一句话识别, 个人实名每月免费 5000 次).
    # 密钥只通过环境变量注入, 严禁写入代码库或提交到 Git。
    tencent_secret_id: str = ""
    tencent_secret_key: SecretStr | None = None
    tencent_asr_region: str = "ap-shanghai"
    ai_base_url: str = "https://api.openai.com/v1"
    ai_api_key: SecretStr | None = None
    asr_model: str = ""
    llm_model: str = ""
    tts_model: str = ""
    # Edge TTS does not need a model identifier. Keep a usable Chinese voice
    # as the default while still allowing deployments to override it.
    tts_voice: str = "zh-CN-XiaoxiaoNeural"
    ai_timeout_seconds: float = 30
    tts_timeout_seconds: float = Field(default=15, ge=3, le=60)
    tts_max_retries: int = Field(default=2, ge=1, le=5)
    # ASR providers can take longer than LLM requests for short recordings.
    # Keep this bounded so a stalled upstream cannot hold a request forever.
    asr_timeout_seconds: float = Field(default=50, ge=5, le=120)
    llm_max_output_tokens: int = 500
    voice_daily_limit: int = 5
    voice_max_audio_bytes: int = 5 * 1024 * 1024
    # 腾讯云一句话识别单次最长 60 秒; 录音文件识别(每月 10h 免费)为异步接口,
    # 需要时再单独接入, 当前统一按 60 秒控制录音长度。
    voice_max_duration_seconds: int = 60
    voice_max_text_length: int = 1000
    voice_rate_limit_seconds: int = 3
    weather_provider: str = "fake"
    weather_timeout_seconds: float = 10
    weather_api_key: SecretStr | None = None
    weather_api_base_url: str = "https://restapi.amap.com/v3/weather/weatherInfo"
    weather_geocode_base_url: str = "https://restapi.amap.com/v3/geocode/regeo"
    # Whole Amap forecast JSON (today + 3 days) cached once; 12h keeps data
    # fresh while letting a multi-instance / restarted container reuse it.
    weather_cache_ttl_seconds: int = 43200
    weather_adcode_cache_ttl_seconds: int = 2592000
    weather_daily_request_limit: int = 150
    # Coordinate grid size (degrees) for the reverse-geocode cache key. Frontend
    # location drifts by tens of metres; a ~0.02deg (~2.2km) grid keeps that
    # drift on a cache hit instead of forcing a fresh regeo on every open.
    weather_coord_grid_degrees: float = 0.02
    wechat_app_id: str = ""
    wechat_app_secret: SecretStr | None = None
    wechat_api_base_url: str = "https://api.weixin.qq.com/sns/jscode2session"
    cloudbase_env_id: str = "prod-d8gjvi3go3d38f398"
    auth_token_secret: SecretStr | None = None
    auth_token_ttl_seconds: int = 60 * 60 * 24 * 30

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")


def validate_startup_settings(settings: Settings) -> None:
    """Reject unsafe storage defaults before a production service starts."""
    if settings.app_env.strip().lower() == "production" and settings.database_url.startswith("sqlite"):
        raise RuntimeError(
            "Production DATABASE_URL must use persistent MySQL or PostgreSQL storage; SQLite is not supported."
        )


@lru_cache
def get_settings() -> Settings:
    return Settings()
