from __future__ import annotations

import hashlib
import hmac
import logging
import re
import time

import httpx
from fastapi import Header, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.models import User
from app.services.http_transport import outbound_ssl_context

logger = logging.getLogger(__name__)


def _safe_connection_detail(exc: BaseException) -> str:
    """Return useful transport diagnostics without logging request URLs or secrets."""
    cause = exc.__cause__ or exc
    detail = re.sub(r"https?://\S+", "<redacted-url>", str(cause)).strip()
    return f"{type(cause).__name__}: {detail[:300] or 'no detail'}"


class WechatAuthError(RuntimeError):
    """The WeChat code exchange failed without exposing provider details."""


class AuthService:
    dev_prefix = "dev:"
    wechat_prefix = "wx:"
    prefix = dev_prefix

    def authenticate_dev(self, db: Session, subject: str) -> tuple[User, str]:
        user = db.scalar(select(User).where(User.dev_subject == subject))
        if user is None:
            user = User(dev_subject=subject)
            db.add(user)
            db.commit()
            db.refresh(user)
        return user, f"{self.dev_prefix}{user.id}"

    # Backward-compatible name for development fixtures and integrations.
    def authenticate(self, db: Session, subject: str) -> tuple[User, str]:
        return self.authenticate_dev(db, subject)

    def authenticate_cloudbase(
        self,
        db: Session,
        openid: str,
        appid: str,
        env_id: str,
        settings: Settings | None = None,
    ) -> tuple[User, str]:
        """Authenticate identity injected by the private WeChat CloudBase gateway."""
        settings = settings or get_settings()
        token_secret = settings.auth_token_secret.get_secret_value() if settings.auth_token_secret else ""
        expected_appid = settings.wechat_app_id.strip()
        expected_env = settings.cloudbase_env_id.strip()
        if not token_secret or not expected_appid or not expected_env:
            raise WechatAuthError("微信云托管登录尚未配置")
        if not hmac.compare_digest(appid.strip(), expected_appid) or not hmac.compare_digest(env_id.strip(), expected_env):
            raise WechatAuthError("微信云托管身份校验失败")
        normalized_openid = openid.strip()
        if not normalized_openid or len(normalized_openid) > 128 or not re.fullmatch(r"[A-Za-z0-9_-]+", normalized_openid):
            raise WechatAuthError("微信云托管身份无效")
        return self._user_and_token(db, normalized_openid, settings)

    async def authenticate_wechat(self, db: Session, code: str, settings: Settings | None = None) -> tuple[User, str]:
        settings = settings or get_settings()
        app_secret = settings.wechat_app_secret.get_secret_value() if settings.wechat_app_secret else ""
        token_secret = settings.auth_token_secret.get_secret_value() if settings.auth_token_secret else ""
        if not settings.wechat_app_id.strip() or not app_secret or not token_secret:
            raise WechatAuthError("微信登录服务尚未配置")
        try:
            transport = httpx.AsyncHTTPTransport(retries=2, verify=outbound_ssl_context())
            async with httpx.AsyncClient(
                timeout=settings.ai_timeout_seconds,
                transport=transport,
                trust_env=False,
            ) as client:
                response = await client.get(
                    settings.wechat_api_base_url,
                    params={
                        "appid": settings.wechat_app_id,
                        "secret": app_secret,
                        "js_code": code,
                        "grant_type": "authorization_code",
                    },
                )
                response.raise_for_status()
                payload = response.json()
        except httpx.TimeoutException as exc:
            logger.warning("WeChat code exchange timed out")
            raise WechatAuthError("微信登录服务暂不可用") from exc
        except httpx.HTTPStatusError as exc:
            logger.warning("WeChat code exchange returned HTTP %s", exc.response.status_code)
            raise WechatAuthError("微信登录服务暂不可用") from exc
        except httpx.RequestError as exc:
            logger.warning(
                "WeChat code exchange request failed: %s (%s)",
                type(exc).__name__,
                _safe_connection_detail(exc),
            )
            raise WechatAuthError("微信登录服务暂不可用") from exc
        except (ValueError, TypeError) as exc:
            logger.warning("WeChat code exchange returned an invalid response")
            raise WechatAuthError("微信登录服务暂不可用") from exc
        if not isinstance(payload, dict) or not payload.get("openid"):
            if isinstance(payload, dict):
                logger.warning("WeChat code exchange rejected the code (errcode=%s)", payload.get("errcode", "missing"))
            # Do not return errcode/errmsg to the client; they may reveal app configuration.
            raise WechatAuthError("微信登录失败，请稍后重试")
        openid = str(payload["openid"])
        return self._user_and_token(db, openid, settings)

    def _user_and_token(self, db: Session, openid: str, settings: Settings) -> tuple[User, str]:
        user = db.scalar(select(User).where(User.wechat_openid == openid))
        if user is None:
            user = User(wechat_openid=openid)
            db.add(user)
            db.commit()
            db.refresh(user)
        return user, self._issue_token(user.id, openid, settings)

    def _issue_token(self, user_id: int, openid: str, settings: Settings) -> str:
        secret = settings.auth_token_secret.get_secret_value() if settings.auth_token_secret else ""
        issued = int(time.time())
        body = f"{user_id}:{issued}:{openid}"
        signature = hmac.new(secret.encode(), body.encode(), hashlib.sha256).hexdigest()
        # The openid is signed but not put in the client-visible token.
        return f"{self.wechat_prefix}{user_id}:{issued}:{signature}"

    def resolve(self, db: Session, token: str, settings: Settings | None = None) -> User:
        settings = settings or get_settings()
        if token.startswith(self.dev_prefix):
            return self._resolve_dev(db, token)
        if token.startswith(self.wechat_prefix):
            return self._resolve_wechat(db, token, settings)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="无效身份")

    def _resolve_dev(self, db: Session, token: str) -> User:
        try:
            user_id = int(token.removeprefix(self.dev_prefix))
        except ValueError as exc:
            raise HTTPException(status_code=401, detail="无效身份") from exc
        user = db.get(User, user_id)
        if user is None:
            raise HTTPException(status_code=401, detail="身份不存在")
        return user

    def _resolve_wechat(self, db: Session, token: str, settings: Settings) -> User:
        secret = settings.auth_token_secret.get_secret_value() if settings.auth_token_secret else ""
        if not secret:
            raise HTTPException(status_code=401, detail="登录配置无效")
        parts = token.split(":")
        if len(parts) != 4:
            raise HTTPException(status_code=401, detail="无效身份")
        _, user_text, issued_text, signature = parts
        try:
            user_id, issued = int(user_text), int(issued_text)
        except ValueError as exc:
            raise HTTPException(status_code=401, detail="无效身份") from exc
        now = int(time.time())
        if issued > now + 60 or now - issued > settings.auth_token_ttl_seconds:
            raise HTTPException(status_code=401, detail="登录已过期")
        user = db.get(User, user_id)
        if user is None or not user.wechat_openid:
            raise HTTPException(status_code=401, detail="身份不存在")
        body = f"{user_id}:{issued}:{user.wechat_openid}"
        expected = hmac.new(secret.encode(), body.encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(signature, expected):
            raise HTTPException(status_code=401, detail="无效身份")
        return user


auth_service = AuthService()
DevAuthService = AuthService


def bearer_token(authorization: str | None = Header(default=None)) -> str:
    if not authorization:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="需要登录")
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(status_code=401, detail="需要登录")
    return token
