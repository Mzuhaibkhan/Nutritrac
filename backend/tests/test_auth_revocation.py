"""Pytest suite for Clerk JWT caching, exp bounds, and webhook session revocation."""
import base64
import hashlib
import hmac
import json
import os
import sys
import time
import types
from pathlib import Path

import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from flask import Flask, g, jsonify


BACKEND_ROOT = Path(__file__).resolve().parents[1]
APP_DIR = BACKEND_ROOT / "app"
ROUTES_DIR = APP_DIR / "routes"


def _load_auth_modules():
    """Import app.auth and app.routes.auth_webhook cleanly without optional app deps."""
    if str(BACKEND_ROOT) not in sys.path:
        sys.path.insert(0, str(BACKEND_ROOT))

    if "app" not in sys.modules:
        app_pkg = types.ModuleType("app")
        app_pkg.__path__ = [str(APP_DIR)]
        sys.modules["app"] = app_pkg

    if "app.routes" not in sys.modules:
        routes_pkg = types.ModuleType("app.routes")
        routes_pkg.__path__ = [str(ROUTES_DIR)]
        sys.modules["app.routes"] = routes_pkg

    import app.auth as auth_mod
    import app.routes.auth_webhook as webhook_mod

    return auth_mod, webhook_mod


auth_mod, webhook_mod = _load_auth_modules()


def _sign_svix(secret_bytes: bytes, msg_id: str, timestamp: int, raw_body: str) -> str:
    signed_content = f"{msg_id}.{timestamp}.{raw_body}".encode("utf-8")
    digest = hmac.new(secret_bytes, signed_content, hashlib.sha256).digest()
    return f"v1,{base64.b64encode(digest).decode('ascii')}"


@pytest.fixture()
def auth_client(monkeypatch):
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    public_pem = private_key.public_key().public_bytes(
        serialization.Encoding.PEM,
        serialization.PublicFormat.SubjectPublicKeyInfo,
    ).decode("utf-8")
    private_pem = private_key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    ).decode("utf-8")

    webhook_secret_raw = b"nutritrack_test_webhook_secret_32b"
    monkeypatch.setenv("CLERK_JWT_KEY", public_pem)
    monkeypatch.setenv(
        "CLERK_WEBHOOK_SIGNING_SECRET",
        "whsec_" + base64.b64encode(webhook_secret_raw).decode("ascii"),
    )

    auth_mod._token_cache.clear()
    auth_mod._revoked_sessions.clear()

    flask_app = Flask(__name__)
    flask_app.register_blueprint(webhook_mod.auth_webhook_bp, url_prefix="/api")

    @flask_app.route("/api/_test/protected")
    @auth_mod.require_auth
    def protected_route():
        return jsonify({"user_id": g.user_id, "sid": g.session_id})

    return flask_app.test_client(), private_pem, webhook_secret_raw


def test_require_auth_rejects_missing_and_expired_tokens(auth_client):
    client, private_pem, _ = auth_client

    missing = client.get("/api/_test/protected")
    assert missing.status_code == 401

    expired_token = jwt.encode(
        {"sub": "user_1", "sid": "sess_exp", "exp": int(time.time()) - 10},
        private_pem,
        algorithm="RS256",
    )
    expired = client.get(
        "/api/_test/protected",
        headers={"Authorization": f"Bearer {expired_token}"},
    )
    assert expired.status_code == 401


def test_cached_token_evicted_when_exp_elapses(auth_client):
    client, _, _ = auth_client
    auth_mod._token_cache["stale_tok"] = {
        "user_id": "user_1",
        "sid": "sess_stale",
        "exp": int(time.time()) - 1,
    }

    res = client.get(
        "/api/_test/protected",
        headers={"Authorization": "Bearer stale_tok"},
    )
    assert res.status_code == 401
    assert "stale_tok" not in auth_mod._token_cache


@pytest.mark.parametrize("event_type", ["session.revoked", "session.ended", "session.removed"])
def test_webhook_revokes_cached_session_immediately(auth_client, event_type):
    client, private_pem, secret_bytes = auth_client
    now = int(time.time())
    token = jwt.encode(
        {"sub": "user_abc", "sid": "sess_target", "exp": now + 60},
        private_pem,
        algorithm="RS256",
    )

    ok_res = client.get(
        "/api/_test/protected",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert ok_res.status_code == 200
    assert ok_res.get_json() == {"user_id": "user_abc", "sid": "sess_target"}

    body = json.dumps({"type": event_type, "data": {"id": "sess_target"}})
    sig = _sign_svix(secret_bytes, "msg_1", now, body)
    wh_res = client.post(
        "/api/auth/clerk-webhook",
        data=body,
        content_type="application/json",
        headers={"svix-id": "msg_1", "svix-timestamp": str(now), "svix-signature": sig},
    )
    assert wh_res.status_code == 200
    assert wh_res.get_json() == {
        "received": True,
        "event": event_type,
        "evicted_tokens": 1,
    }

    revoked_res = client.get(
        "/api/_test/protected",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert revoked_res.status_code == 401


def test_webhook_fails_closed_on_missing_secret_bad_sig_and_old_timestamp(auth_client, monkeypatch):
    client, _, secret_bytes = auth_client
    now = int(time.time())
    body = json.dumps({"type": "session.revoked", "data": {"id": "sess_x"}})

    bad_sig_res = client.post(
        "/api/auth/clerk-webhook",
        data=body,
        content_type="application/json",
        headers={"svix-id": "msg_2", "svix-timestamp": str(now), "svix-signature": "v1,bad"},
    )
    assert bad_sig_res.status_code == 401

    stale_ts = now - 600
    stale_sig = _sign_svix(secret_bytes, "msg_3", stale_ts, body)
    stale_res = client.post(
        "/api/auth/clerk-webhook",
        data=body,
        content_type="application/json",
        headers={
            "svix-id": "msg_3",
            "svix-timestamp": str(stale_ts),
            "svix-signature": stale_sig,
        },
    )
    assert stale_res.status_code == 401

    missing_hdr_res = client.post("/api/auth/clerk-webhook", data=body, content_type="application/json")
    assert missing_hdr_res.status_code == 400

    monkeypatch.delenv("CLERK_WEBHOOK_SIGNING_SECRET", raising=False)
    unconfigured_res = client.post(
        "/api/auth/clerk-webhook",
        data=body,
        content_type="application/json",
    )
    assert unconfigured_res.status_code == 503
