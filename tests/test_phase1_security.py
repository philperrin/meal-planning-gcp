"""
Phase 1 Security, Crypto, Baseline Endpoints, and Guest Isolation Tests.
Validates MHDV Standards Alignment SPEC Phase 1 requirements.
"""

import os
from unittest.mock import patch
import pytest

from app import create_app
from config import Config
from core.auth import (
    SESSION_PERSONAL_KEY,
    SESSION_TOKEN_KEY,
    get_user_credentials,
    store_session_tokens,
)
from core.crypto import (
    CryptoError,
    decrypt_json,
    decrypt_text,
    encrypt_json,
    encrypt_text,
    is_encrypted_token,
)

STATIC_TEST_KEY = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff"
STATIC_TEST_IV = bytes.fromhex("0102030405060708090a0b0c")


# ==============================================================================
# Cross-Runtime AES-256-GCM Crypto Tests
# ==============================================================================

def test_crypto_roundtrip_text_and_json():
    secret = "sk-ant-api03-test-secret-value-9999"
    token = encrypt_text(secret, key_hex=STATIC_TEST_KEY)
    assert is_encrypted_token(token)
    assert secret not in token
    assert decrypt_text(token, key_hex=STATIC_TEST_KEY) == secret

    payload = {"token": "ya29.abc", "refresh_token": "1//xyz", "scopes": ["openid"]}
    enc_json = encrypt_json(payload, key_hex=STATIC_TEST_KEY)
    assert is_encrypted_token(enc_json)
    assert "ya29.abc" not in enc_json
    assert decrypt_json(enc_json, key_hex=STATIC_TEST_KEY) == payload


def test_crypto_deterministic_cross_runtime_vector():
    """
    Pins the exact v1:<b64iv>:<b64tag>:<b64ct> AES-256-GCM wire format
    so Phase 5 Node.js crypto.createDecipheriv can verify byte-for-byte parity.
    """
    token = encrypt_text("mhdv-byok-vector", key_hex=STATIC_TEST_KEY, iv=STATIC_TEST_IV)
    parts = token.split(":")
    assert len(parts) == 4
    assert parts[0] == "v1"
    assert parts[1] == "AQIDBAUGBwgJCgsM"  # base64(0102030405060708090a0b0c)
    assert decrypt_text(token, key_hex=STATIC_TEST_KEY) == "mhdv-byok-vector"


def test_crypto_rejects_tampering_and_wrong_key():
    token = encrypt_text("sensitive-key", key_hex=STATIC_TEST_KEY)
    wrong_key = "ff" * 32

    with pytest.raises(CryptoError):
        decrypt_text(token, key_hex=wrong_key)

    parts = token.split(":")
    tampered = f"{parts[0]}:{parts[1]}:{parts[2]}:AAAA"
    with pytest.raises(CryptoError):
        decrypt_text(tampered, key_hex=STATIC_TEST_KEY)

    with pytest.raises(CryptoError):
        decrypt_text("not-a-valid-token", key_hex=STATIC_TEST_KEY)

    with pytest.raises(CryptoError):
        encrypt_text("abc", key_hex="too-short")


# ==============================================================================
# OAuth Session Cookie & Environment Security Tests
# ==============================================================================

def test_session_tokens_encrypted_and_strip_client_secret(app):
    with app.test_request_context("/"):
        store_session_tokens({
            "token": "ya29.super-secret-access",
            "refresh_token": "1//super-secret-refresh",
            "client_id": "should-be-stripped",
            "client_secret": "GOCSPX-MUST-NEVER-BE-IN-COOKIE",
            "scopes": ["openid"],
        })
        from flask import session
        raw_stored = session[SESSION_TOKEN_KEY]
        assert is_encrypted_token(raw_stored)
        assert "GOCSPX-MUST-NEVER-BE-IN-COOKIE" not in raw_stored
        assert "ya29.super-secret-access" not in raw_stored

        decrypted = decrypt_json(raw_stored)
        assert "client_secret" not in decrypted
        assert "client_id" not in decrypted

        creds = get_user_credentials()
        assert creds is not None
        assert creds.token == "ya29.super-secret-access"
        assert creds.client_id == Config.GOOGLE_CLIENT_ID
        assert creds.client_secret == Config.GOOGLE_CLIENT_SECRET


def test_production_env_enforces_secure_cookie_and_no_insecure_transport(monkeypatch):
    monkeypatch.setattr(Config, "APP_ENV", "production")
    monkeypatch.setenv("OAUTHLIB_INSECURE_TRANSPORT", "1")
    prod_app = create_app()
    assert prod_app.config["SESSION_COOKIE_SECURE"] is True
    assert "OAUTHLIB_INSECURE_TRANSPORT" not in os.environ


def test_palette_tester_blocked_in_production(monkeypatch):
    monkeypatch.setattr(Config, "APP_ENV", "production")
    prod_app = create_app()
    prod_client = prod_app.test_client()

    assert prod_client.get("/palette-tester").status_code == 404
    assert prod_client.get("/static/palette_tester.html").status_code == 404


def test_palette_tester_available_in_local_and_dev(monkeypatch):
    for env_name in ("local", "dev"):
        monkeypatch.setattr(Config, "APP_ENV", env_name)
        env_app = create_app()
        resp = env_app.test_client().get("/palette-tester")
        assert resp.status_code == 200


# ==============================================================================
# MHDV Standard Baseline Endpoints (/api/health, /api/auth/*)
# ==============================================================================

def test_health_endpoint(client):
    resp = client.get("/api/health")
    assert resp.status_code == 200
    data = resp.get_json()
    assert data["status"] == "ok"
    assert data["appEnv"] == "local"
    assert data["version"] == Config.APP_VERSION
    assert data["schemaVersion"] == Config.SCHEMA_VERSION


def test_auth_me_and_logout_never_leak_api_keys(auth_client):
    from services.user_store import get_user_store

    secret_key = "AIzaSySuperSecretPersonalKey9876"
    save_resp = auth_client.post("/api/settings/api-key", json={"apiKey": secret_key})
    assert save_resp.status_code == 200

    # Verify user_store persists encrypted key rather than plaintext (and nothing leaked to cookie)
    stored_doc = get_user_store().get_user("google-sub-test-123")
    assert stored_doc is not None
    enc_val = stored_doc["aiConfig"]["encryptedApiKey"]
    assert is_encrypted_token(enc_val)
    assert secret_key not in enc_val

    # /api/auth/me exposes only PublicAiConfig (keyLast4, never plaintext or ciphertext)
    me_resp = auth_client.get("/api/auth/me")
    assert me_resp.status_code == 200
    me_data = me_resp.get_json()
    assert me_data["authenticated"] is True
    assert me_data["user"]["email"] == "testuser@gmail.com"
    assert me_data["aiConfig"]["hasCustomApiKey"] is True
    assert me_data["aiConfig"]["keyLast4"] == "9876"
    assert secret_key not in me_resp.get_data(as_text=True)
    assert enc_val not in me_resp.get_data(as_text=True)

    # POST /api/auth/logout clears session
    logout_resp = auth_client.post("/api/auth/logout")
    assert logout_resp.status_code == 200
    assert logout_resp.get_json()["success"] is True

    me_after = auth_client.get("/api/auth/me").get_json()
    assert me_after["authenticated"] is False
    assert me_after["user"] is None
    assert me_after["aiConfig"]["hasCustomApiKey"] is False


def test_dev_mock_auth_strictly_local_only(monkeypatch, temp_db_path):
    # Disabled by default in local
    monkeypatch.setattr(Config, "APP_ENV", "local")
    monkeypatch.setattr(Config, "DEV_MOCK_AUTH", False)
    monkeypatch.setattr(Config, "LOCAL_DB_PATH", temp_db_path)
    app_disabled = create_app()
    assert app_disabled.test_client().post("/api/auth/dev-login").status_code == 404

    # Forbidden in production even if DEV_MOCK_AUTH is accidentally True
    monkeypatch.setattr(Config, "APP_ENV", "production")
    monkeypatch.setattr(Config, "DEV_MOCK_AUTH", True)
    app_prod = create_app()
    assert app_prod.test_client().post("/api/auth/dev-login").status_code == 404

    # Allowed strictly when APP_ENV == 'local' AND DEV_MOCK_AUTH == True
    monkeypatch.setattr(Config, "APP_ENV", "local")
    monkeypatch.setattr(Config, "DEV_MOCK_AUTH", True)
    app_local = create_app()
    c = app_local.test_client()
    resp = c.post("/api/auth/dev-login")
    assert resp.status_code == 200
    assert resp.get_json()["user"]["email"] == "dev@localhost"
    assert c.get("/api/auth/me").get_json()["authenticated"] is True


# ==============================================================================
# Guest Mode Write Isolation & Sanitized Error Handling
# ==============================================================================

@pytest.mark.parametrize(
    "method,path,payload",
    [
        ("POST", "/api/preferences", {"allergies": "peanuts"}),
        ("POST", "/api/preferences/skip-welcome", {"skip": True}),
        ("POST", "/api/settings/api-key", {"apiKey": "AIzaSyTest1234"}),
        ("DELETE", "/api/settings/api-key", None),
        ("PUT", "/api/meal-plan/active", {"recipes": []}),
        ("POST", "/api/meal-plan/approve", {"approvedMealsWithDates": [{"name": "Pasta", "date": "2026-12-28"}]}),
        ("GET", "/api/recipes/history", None),
        ("POST", "/api/recipes/create-doc", {"recipeName": "Pasta"}),
        ("POST", "/api/recipes/favorite", {"recipeName": "Pasta", "isFavorite": True}),
        ("POST", "/api/recipes/rating", {"recipeName": "Pasta", "rating": 5}),
        ("POST", "/api/shopping/sync", {"checkedItems": ["milk"], "customItems": []}),
        ("DELETE", "/api/recipes", {"recipeNames": ["Pasta"]}),
        ("POST", "/api/recipes/import/interpret", {"rawText": "Pasta with sauce"}),
        ("POST", "/api/recipes/import/save", {"recipe": {"name": "Pasta"}}),
    ],
)
def test_unauthenticated_protected_endpoints_return_401(client, method, path, payload):
    fn = getattr(client, method.lower())
    resp = fn(path, json=payload) if payload is not None else fn(path)
    assert resp.status_code == 401
    data = resp.get_json()
    assert data["success"] is False


def test_unhandled_exception_is_sanitized(auth_client):
    with patch("routes.api.get_storage_provider", side_effect=RuntimeError("secret internal db password leak")):
        resp = auth_client.get("/api/data")
    assert resp.status_code == 500
    data = resp.get_json()
    assert data["success"] is False
    assert data["error"] == "An unexpected server error occurred."
    assert "secret internal db password leak" not in resp.get_data(as_text=True)
