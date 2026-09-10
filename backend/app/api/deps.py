from typing import Annotated

from fastapi import Depends
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.models import User
from app.services.auth import auth_service, bearer_token

Db = Annotated[Session, Depends(get_db)]


def current_user(db: Db, token: Annotated[str, Depends(bearer_token)]) -> User:
    return auth_service.resolve(db, token)


CurrentUser = Annotated[User, Depends(current_user)]

