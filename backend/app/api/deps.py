from typing import Annotated

from fastapi import Depends, HTTPException
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.db.session import get_db
from app.models import User
from app.services.auth import auth_service, bearer_token

Db = Annotated[Session, Depends(get_db)]


def current_user(db: Db, token: Annotated[str, Depends(bearer_token)]) -> User:
    settings = get_settings()
    if token.startswith(auth_service.prefix) and (
        settings.app_env != "development" or not settings.dev_auth_enabled
    ):
        raise HTTPException(status_code=401, detail="开发身份仅限本地开发环境")
    return auth_service.resolve(db, token)


CurrentUser = Annotated[User, Depends(current_user)]
