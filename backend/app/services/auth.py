from fastapi import Header, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import User


class DevAuthService:
    prefix = "dev:"

    def authenticate(self, db: Session, subject: str) -> tuple[User, str]:
        user = db.scalar(select(User).where(User.dev_subject == subject))
        if user is None:
            user = User(dev_subject=subject)
            db.add(user)
            db.commit()
            db.refresh(user)
        return user, f"{self.prefix}{user.id}"

    def resolve(self, db: Session, token: str) -> User:
        if not token.startswith(self.prefix):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="无效身份")
        try:
            user_id = int(token.removeprefix(self.prefix))
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="无效身份") from exc
        user = db.get(User, user_id)
        if user is None:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="身份不存在")
        return user


auth_service = DevAuthService()


def bearer_token(authorization: str = Header()) -> str:
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(status_code=401, detail="需要登录")
    return token

