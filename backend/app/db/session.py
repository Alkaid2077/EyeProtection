from collections.abc import Generator

from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings


def build_engine(database_url: str):
    if database_url.startswith("sqlite"):
        # Busy timeout lets concurrent writers wait instead of failing fast
        # with "database is locked" under request retries.
        return create_engine(
            database_url,
            connect_args={"check_same_thread": False, "timeout": 30},
        )
    # Cloud MySQL may close idle connections (including after automatic
    # suspension). Validate pooled connections and recycle them before common
    # server-side idle timeouts can make a request fail.
    return create_engine(database_url, pool_pre_ping=True, pool_recycle=1800)


engine = build_engine(get_settings().database_url)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def get_db() -> Generator[Session, None, None]:
    with SessionLocal() as session:
        yield session

