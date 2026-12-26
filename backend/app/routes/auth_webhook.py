"""Optional Clerk webhook endpoint for immediate session revocation."""
import base64
import hashlib
import hmac
import os
import time
from flask import Blueprint, jsonify, request
from ..auth import revoke_session

auth_webhook_bp = Blueprint("auth_webhook", __name__)

_REVOCATION_EVENTS = {"session.revoked", "session.ended", "session.removed"}
_WEBHOOK_TOLERANCE_SECONDS = 300


def _verify_svix_signature(
    signing_secret: str,
    svix_id: str,
    svix_timestamp: str,
    svix_signature: str,
    raw_body: str,
) -> tuple[bool, str | None]:
    """Verify Svix/Clerk webhook HMAC-SHA256 signature and timestamp window."""
    try:
        timestamp_int = int(svix_timestamp)
    except ValueError:
        return False, "Invalid svix-timestamp header"

    if abs(time.time() - timestamp_int) > _WEBHOOK_TOLERANCE_SECONDS:
        return False, "Webhook timestamp outside tolerance window"

    raw_secret = signing_secret.strip()
    if raw_secret.startswith("whsec_"):
        raw_secret = raw_secret[len("whsec_"):]
    try:
        secret_bytes = base64.b64decode(raw_secret)
    except Exception:
        return False, "Invalid webhook signing secret configuration"

    signed_content = f"{svix_id}.{svix_timestamp}.{raw_body}".encode("utf-8")
    expected_sig = base64.b64encode(
        hmac.new(secret_bytes, signed_content, hashlib.sha256).digest()
    ).decode("ascii")

    for entry in svix_signature.split():
        parts = entry.split(",", 1)
        if len(parts) == 2 and parts[0] == "v1" and hmac.compare_digest(parts[1], expected_sig):
            return True, None

    return False, "Invalid webhook signature"


@auth_webhook_bp.route("/auth/clerk-webhook", methods=["POST"])
def handle_clerk_webhook():
    """Handle Clerk session revocation webhooks to evict cached JWTs immediately."""
    signing_secret = (
        os.environ.get("CLERK_WEBHOOK_SIGNING_SECRET")
        or os.environ.get("CLERK_WEBHOOK_SECRET")
        or ""
    ).strip()
    if not signing_secret:
        return jsonify({"error": "Clerk webhook signing secret is not configured"}), 503

    svix_id = request.headers.get("svix-id", "").strip()
    svix_timestamp = request.headers.get("svix-timestamp", "").strip()
    svix_signature = request.headers.get("svix-signature", "").strip()
    if not (svix_id and svix_timestamp and svix_signature):
        return jsonify({"error": "Missing Svix signature headers"}), 400

    raw_body = request.get_data(as_text=True)
    is_valid, err_msg = _verify_svix_signature(
        signing_secret, svix_id, svix_timestamp, svix_signature, raw_body
    )
    if not is_valid:
        return jsonify({"error": err_msg or "Invalid signature"}), 401

    payload = request.get_json(silent=True) or {}
    event_type = payload.get("type", "")
    data = payload.get("data") if isinstance(payload.get("data"), dict) else {}

    evicted_tokens = 0
    if event_type in _REVOCATION_EVENTS:
        session_id = data.get("id")
        if isinstance(session_id, str) and session_id:
            evicted_tokens = revoke_session(session_id)

    return jsonify({
        "received": True,
        "event": event_type,
        "evicted_tokens": evicted_tokens,
    }), 200
