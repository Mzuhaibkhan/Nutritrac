"""
Authentication middleware for NutriTrack AI backend.
Verifies Clerk session JWT tokens and extracts user_id.
Supports local PEM public key verification and cached JWKS verification.
"""
import os
import time
import logging
import threading
from functools import wraps
from flask import request, jsonify, g
import jwt
from jwt import PyJWKClient
from cachetools import TTLCache
from werkzeug.exceptions import Unauthorized

# Cache authenticated sessions for up to 60 seconds (bounded by token exp)
_token_cache = TTLCache(maxsize=1000, ttl=60)
# Track recently revoked Clerk session IDs across the short-lived JWT window
_revoked_sessions = TTLCache(maxsize=2000, ttl=120)
_token_lock = threading.Lock()

_jwks_client: PyJWKClient | None = None
_jwks_lock = threading.Lock()


def _get_jwks_client() -> PyJWKClient | None:
    global _jwks_client
    if _jwks_client is not None:
        return _jwks_client

    with _jwks_lock:
        if _jwks_client is not None:
            return _jwks_client

        jwks_url = os.environ.get("CLERK_JWKS_URL")
        if not jwks_url:
            frontend_api = os.environ.get("CLERK_FRONTEND_API", "")
            if frontend_api:
                if not frontend_api.startswith("http"):
                    frontend_api = f"https://{frontend_api}"
                jwks_url = f"{frontend_api.rstrip('/')}/.well-known/jwks.json"

        if jwks_url:
            _jwks_client = PyJWKClient(jwks_url, cache_keys=True, lifespan=3600)

    return _jwks_client


def _is_session_revoked(session_id: str | None) -> bool:
    if not session_id:
        return False
    with _token_lock:
        return session_id in _revoked_sessions


def revoke_session(session_id: str) -> int:
    """Record a revoked Clerk session ID and evict matching cached tokens."""
    if not session_id:
        return 0
    evicted = 0
    with _token_lock:
        _revoked_sessions[session_id] = True
        stale_tokens = [
            tok
            for tok, entry in _token_cache.items()
            if isinstance(entry, dict) and entry.get("sid") == session_id
        ]
        for tok in stale_tokens:
            _token_cache.pop(tok, None)
            evicted += 1
    return evicted


def _decode_clerk_jwt(token: str) -> dict | None:
    """Decode and verify a Clerk RS256 JWT using PEM key first, then JWKS."""
    clerk_jwt_key = os.environ.get("CLERK_JWT_KEY")
    if clerk_jwt_key:
        try:
            pem_key = clerk_jwt_key.strip()
            if not pem_key.startswith("-----BEGIN"):
                pem_key = f"-----BEGIN PUBLIC KEY-----\n{pem_key}\n-----END PUBLIC KEY-----"
            return jwt.decode(
                token,
                pem_key,
                algorithms=["RS256"],
                options={"verify_exp": True, "verify_signature": True},
            )
        except jwt.ExpiredSignatureError:
            raise Unauthorized("Token expired")
        except Exception as err:
            logging.debug(f"Clerk PEM verification failed, falling back to JWKS: {err}")

    client = _get_jwks_client()
    if client:
        try:
            signing_key = client.get_signing_key_from_jwt(token)
            return jwt.decode(
                token,
                signing_key.key,
                algorithms=["RS256"],
                options={"verify_exp": True, "verify_signature": True},
            )
        except jwt.ExpiredSignatureError:
            raise Unauthorized("Token expired")
        except Exception as err:
            logging.error(f"Clerk JWKS verification failed: {err}")
            raise Unauthorized("Invalid user token")

    return None


def require_auth(f):
    """Decorator that enforces Clerk JWT authentication on a route.

    Extracts the Bearer token from the Authorization header,
    verifies it with CLERK_JWT_KEY (PEM) or Clerk JWKS endpoint,
    caches verified sessions in-memory for up to 60 seconds (bounded by JWT exp
    and session revocation checks), and sets g.user_id = payload['sub'].
    """
    @wraps(f)
    def decorated(*args, **kwargs):
        auth_header = request.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            return jsonify({"error": "Missing or invalid authorization header"}), 401

        token = auth_header.split(" ", 1)[1]
        now = time.time()

        # 1. Fast-path: Check TTL session cache (respecting token exp and revocation)
        with _token_lock:
            cached = _token_cache.get(token)
            if isinstance(cached, dict):
                cached_exp = cached.get("exp")
                cached_sid = cached.get("sid")
                if cached_exp is not None and now >= cached_exp:
                    _token_cache.pop(token, None)
                    cached = None
                elif cached_sid and cached_sid in _revoked_sessions:
                    _token_cache.pop(token, None)
                    raise Unauthorized("Session has been revoked")

        if isinstance(cached, dict) and cached.get("user_id"):
            g.user_id = cached["user_id"]
            g.session_id = cached.get("sid")
            g.user_token = token
            return f(*args, **kwargs)

        # 2. Decode via Clerk PEM key or JWKS client
        payload = _decode_clerk_jwt(token)
        user_id = payload.get("sub") if payload else None
        session_id = payload.get("sid") if payload else None
        exp = payload.get("exp") if payload else None

        if not user_id:
            logging.error("Authentication failed: No valid Clerk key configured or token invalid")
            raise Unauthorized("Authentication failed")

        if _is_session_revoked(session_id):
            raise Unauthorized("Session has been revoked")

        # 3. Cache valid session
        with _token_lock:
            _token_cache[token] = {
                "user_id": user_id,
                "sid": session_id,
                "exp": exp,
            }

        g.user_id = user_id
        g.session_id = session_id
        g.user_token = token
        return f(*args, **kwargs)

    return decorated
