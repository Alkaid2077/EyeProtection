from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import inspect, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.api.routes import router
from app.core.config import get_settings, validate_startup_settings
from app.db.session import get_db


def create_app() -> FastAPI:
    settings = get_settings()
    validate_startup_settings(settings)
    app = FastAPI(title="户眼侠 API", version="0.1.0")
    configured_origins = settings.cors_origins.strip()
    origins = ["*"] if configured_origins == "*" else [
        origin.strip() for origin in configured_origins.split(",") if origin.strip()
    ]
    if origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=origins,
            allow_credentials=False,
            allow_methods=["*"],
            allow_headers=["*"],
        )

    @app.middleware("http")
    async def private_response_headers(request, call_next):
        response = await call_next(request)
        response.headers.setdefault("Cache-Control", "no-store")
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        return response

    @app.get("/health/live", include_in_schema=False)
    def health_live() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/health/ready", include_in_schema=False)
    def health_ready(db: Session = Depends(get_db)) -> dict[str, str]:
        try:
            db.execute(text("SELECT 1"))
            table_names = set(inspect(db.get_bind()).get_table_names())
        except SQLAlchemyError as exc:
            raise HTTPException(status_code=503, detail="database unavailable") from exc
        required_tables = {"users", "profiles", "outdoor_logs"}
        if not required_tables.issubset(table_names):
            raise HTTPException(status_code=503, detail="database schema unavailable")
        return {"status": "ready"}

    @app.get("/health/db", include_in_schema=False)
    def health_db(db: Session = Depends(get_db)) -> dict[str, object]:
        """Lightweight connectivity probe for the mini-program startup check.

        Runs one cheap ``SELECT 1``; failures (cold container, dropped pool
        connection) surface as 503 so the client can retry instead of hanging
        on a loading screen.
        """
        try:
            db.execute(text("SELECT 1"))
        except SQLAlchemyError as exc:
            raise HTTPException(status_code=503, detail="数据库连接异常，请稍后重试") from exc
        scheme = get_settings().database_url.split("://", 1)[0].split("+", 1)[0]
        return {"ok": True, "database": scheme}

    app.include_router(router)
    return app


app = create_app()
