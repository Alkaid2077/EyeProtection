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
    voice_max_duration_seconds: int = 120
    voice_max_text_length: int = 1000
    voice_rate_limit_seconds: int = 3
    weather_provider: str = "fake"
    weather_timeout_seconds: float = 10
    weather_api_key: SecretStr | None = None
    weather_api_base_url: str = "https://restapi.amap.com/v3/weather/weatherInfo"
    weather_geocode_base_url: str = "https://restapi.amap.com/v3/geocode/regeo"
    weather_cache_ttl_seconds: int = 14400
    weather_adcode_cache_ttl_seconds: int = 2592000
    weather_daily_request_limit: int = 150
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
