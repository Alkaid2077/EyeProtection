import pytest

from app.core.config import Settings, validate_startup_settings
from app.db.session import build_engine


def test_production_rejects_container_local_sqlite():
    settings = Settings(app_env="production", database_url="sqlite:///./huyanxia_dev.db")

    with pytest.raises(RuntimeError, match="persistent MySQL or PostgreSQL"):
        validate_startup_settings(settings)


def test_development_allows_sqlite():
    validate_startup_settings(Settings(app_env="development", database_url="sqlite:///./huyanxia_dev.db"))


def test_mysql_engine_checks_and_recycles_pooled_connections():
    engine = build_engine("mysql+pymysql://user:password@127.0.0.1:3306/huyanxia")
    try:
        assert engine.pool._pre_ping is True
        assert engine.pool._recycle == 1800
    finally:
        engine.dispose()
