from functools import lru_cache

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_env: str = "development"
    dev_auth_enabled: bool = True
    database_url: str = "sqlite:///./huyanxia_dev.db"
    cors_origins: str = "*"
    asr_provider: str = "fake"
    llm_provider: str = "fake"
    tts_provider: str = "fake"
    ai_base_url: str = "https://api.openai.com/v1"
    ai_api_key: SecretStr | None = None
    asr_model: str = ""
    llm_model: str = ""
    tts_model: str = ""
    tts_voice: str = ""
    ai_timeout_seconds: float = 30
    llm_max_output_tokens: int = 500
    voice_daily_limit: int = 5
    voice_max_audio_bytes: int = 5 * 1024 * 1024
    voice_max_duration_seconds: int = 120
    voice_max_text_length: int = 1000
    voice_rate_limit_seconds: int = 3
    weather_provider: str = "fake"
    weather_timeout_seconds: float = 10

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")


@lru_cache
def get_settings() -> Settings:
    return Settings()
