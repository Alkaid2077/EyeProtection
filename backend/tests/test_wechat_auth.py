import ssl

from pydantic import SecretStr

from app.core.config import Settings
from app.services import auth
from app.services.http_transport import outbound_ssl_context


class _Response:
    def raise_for_status(self):
        return None

    def json(self):
        return {"openid": "openid-test"}


class _Client:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return None

    async def get(self, url, params):
        assert params["grant_type"] == "authorization_code"
        assert params["js_code"] == "one-time-code"
        assert params["secret"] == "server-secret"
        return _Response()

    def __init__(self, **kwargs):
        return None


def test_wechat_code_exchange_issues_signed_token(client, monkeypatch):
    settings = Settings(
        wechat_app_id="mini-app-id",
        wechat_app_secret=SecretStr("server-secret"),
        auth_token_secret=SecretStr("a-long-server-token-secret"),
        auth_token_ttl_seconds=3600,
    )
    monkeypatch.setattr(auth.httpx, "AsyncClient", _Client)
    monkeypatch.setattr(auth, "get_settings", lambda: settings)
    response = client.post("/auth/wechat", json={"code": "one-time-code"})
    assert response.status_code == 200
    token = response.json()["access_token"]
    assert token.startswith("wx:")
    profiles = client.get("/profiles", headers={"Authorization": f"Bearer {token}"})
    assert profiles.status_code == 200


def test_wechat_login_fails_closed_without_server_configuration(client, monkeypatch):
    monkeypatch.setattr(
        auth,
        "get_settings",
        lambda: Settings(wechat_app_id="", wechat_app_secret=None, auth_token_secret=None),
    )
    response = client.post("/auth/wechat", json={"code": "one-time-code"})
    assert response.status_code == 503
    assert "尚未配置" in response.json()["detail"]


def test_cloudbase_identity_issues_token_without_code_exchange(client, monkeypatch):
    settings = Settings(
        wechat_app_id="mini-app-id",
        cloudbase_env_id="prod-test",
        auth_token_secret=SecretStr("a-long-server-token-secret"),
    )
    monkeypatch.setattr(auth, "get_settings", lambda: settings)
    response = client.post(
        "/auth/wechat",
        json={"code": "unused-private-link-code"},
        headers={
            "X-WX-OPENID": "openid_private_123",
            "X-WX-APPID": "mini-app-id",
            "X-WX-ENV": "prod-test",
        },
    )
    assert response.status_code == 200
    assert response.json()["access_token"].startswith("wx:")


def test_cloudbase_identity_rejects_wrong_environment(client, monkeypatch):
    settings = Settings(
        wechat_app_id="mini-app-id",
        cloudbase_env_id="prod-test",
        auth_token_secret=SecretStr("a-long-server-token-secret"),
    )
    monkeypatch.setattr(auth, "get_settings", lambda: settings)
    response = client.post(
        "/auth/wechat",
        json={"code": "unused-private-link-code"},
        headers={
            "X-WX-OPENID": "openid_private_123",
            "X-WX-APPID": "mini-app-id",
            "X-WX-ENV": "wrong-environment",
        },
    )
    assert response.status_code == 503
    assert "身份校验失败" in response.json()["detail"]


def test_outbound_ssl_context_keeps_certificate_verification_enabled():
    context = outbound_ssl_context()
    assert context.verify_mode == ssl.CERT_REQUIRED
    assert context.check_hostname is True


def test_connection_diagnostics_redact_urls():
    error = RuntimeError("failed to connect to https://example.test/path?secret=do-not-log")
    detail = auth._safe_connection_detail(error)
    assert "<redacted-url>" in detail
    assert "do-not-log" not in detail
