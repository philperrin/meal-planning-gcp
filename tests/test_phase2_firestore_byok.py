"""
Phase 2 Tests: Thin Firestore User Metadata Store, Multi-Provider BYOK AI
(Google Gemini, OpenAI, Anthropic), Starter-Key Rate Limiting, Profile APIs,
Account Export (Sanitized), and Permanent Account Deletion.
"""

import json
from unittest.mock import MagicMock, patch
import pytest

from config import Config
from core.crypto import decrypt_text, is_encrypted_token
from core.exceptions import AppError, GeminiQuotaError
from core.rate_limit import starter_ai_limiter
from services.ai_service import (
    generate_structured_json,
    get_models_for_provider,
    parse_json_from_model_output,
    test_api_key,
)
from services.user_store import FirestoreUserStore, LocalUserStore, get_user_store


def _mock_response(status_code: int, json_body: dict = None, text: str = ""):
    resp = MagicMock()
    resp.status_code = status_code
    resp.json.return_value = json_body or {}
    resp.text = text or json.dumps(json_body or {})
    return resp


# ==============================================================================
# 1. User Metadata Store (Local & Mocked Firestore + [NEW_USER_ALERT])
# ==============================================================================

def test_local_user_store_first_login_emits_alert_and_returning_preserves_display_name(tmp_path, capsys):
    store = LocalUserStore(str(tmp_path / "users.json"))

    doc1, is_new1 = store.record_login(
        uid="sub-001",
        email="phil@example.com",
        display_name="Phil Perrin",
        photo_url="https://example.com/p.png",
    )
    assert is_new1 is True
    assert doc1["uid"] == "sub-001"
    assert doc1["loginCount"] == 1
    assert doc1["aiConfig"]["provider"] == "gemini"
    assert doc1["aiConfig"]["modelTier"] == "fast"
    assert doc1["aiConfig"]["encryptedApiKey"] is None

    captured = capsys.readouterr().out
    assert "[NEW_USER_ALERT]" in captured
    assert '"app_name": "meal-planner"' in captured

    # User customizes displayName
    store.update_profile("sub-001", display_name="Chef Phil")

    # Returning login should NOT re-emit alert and must preserve custom displayName
    doc2, is_new2 = store.record_login(
        uid="sub-001",
        email="phil@example.com",
        display_name="Phil Perrin",
    )
    assert is_new2 is False
    assert doc2["loginCount"] == 2
    assert doc2["displayName"] == "Chef Phil"
    assert "[NEW_USER_ALERT]" not in capsys.readouterr().out


def test_firestore_user_store_reads_writes_and_deletes():
    fake_db = {}

    class FakeSnap:
        def __init__(self, doc_id):
            self._id = doc_id
            self.exists = doc_id in fake_db

        def to_dict(self):
            return dict(fake_db[self._id])

    class FakeDocRef:
        def __init__(self, doc_id):
            self._id = doc_id

        def get(self):
            return FakeSnap(self._id)

        def set(self, data, merge=False):
            if merge and self._id in fake_db:
                fake_db[self._id].update(data)
            else:
                fake_db[self._id] = dict(data)

        def delete(self):
            fake_db.pop(self._id, None)

    mock_client = MagicMock()
    mock_client.collection.return_value.document.side_effect = FakeDocRef

    fs_store = FirestoreUserStore(project_id="meal-planning-app-507921", collection_name="users", client=mock_client)
    doc, is_new = fs_store.record_login("sub-fs-1", "fs@example.com", "FS User")
    assert is_new is True
    assert fake_db["sub-fs-1"]["email"] == "fs@example.com"
    assert fs_store.get_user("sub-fs-1")["displayName"] == "FS User"
    assert fs_store.delete_user("sub-fs-1") is True
    assert fs_store.get_user("sub-fs-1") is None


# ==============================================================================
# 2. Multi-Provider BYOK AI Adapter (Gemini, OpenAI, Anthropic)
# ==============================================================================

def test_parse_json_from_model_output_strips_fences_and_preamble():
    fenced = '```json\n{"recipes": [{"name": "Tacos"}]}\n```'
    assert parse_json_from_model_output(fenced)["recipes"][0]["name"] == "Tacos"

    wrapped = 'Sure! Here is your JSON:\n{"ok": true}\nEnjoy!'
    assert parse_json_from_model_output(wrapped) == {"ok": True}


def test_model_tier_mapping_all_providers():
    assert get_models_for_provider("gemini", "fast")[0] == Config.GEMINI_FALLBACK_MODELS[0]
    assert get_models_for_provider("gemini", "quality")[0] == Config.GEMINI_QUALITY_MODELS[0]
    assert get_models_for_provider("openai", "fast") == [Config.OPENAI_FAST_MODEL]
    assert get_models_for_provider("openai", "quality")[0] == Config.OPENAI_QUALITY_MODEL
    assert get_models_for_provider("anthropic", "fast") == [Config.ANTHROPIC_FAST_MODEL]
    assert get_models_for_provider("anthropic", "quality")[0] == Config.ANTHROPIC_QUALITY_MODEL


def test_ai_adapter_gemini_openai_anthropic_calls():
    # 1. Gemini (uses x-goog-api-key header, not URL query param)
    gemini_resp = _mock_response(200, {
        "candidates": [{"content": {"parts": [{"text": '{"ok": true}'}]}}]
    })
    with patch("services.ai_service.requests.post", return_value=gemini_resp) as mock_post:
        res = generate_structured_json("hello", provider="gemini", model_tier="fast", api_key="AIzaTest", key_type="personal")
        assert res["data"] == {"ok": True}
        assert res["provider"] == "gemini"
        _, kwargs = mock_post.call_args
        assert kwargs["headers"]["x-goog-api-key"] == "AIzaTest"

    # 2. OpenAI (uses Bearer token + json_object)
    openai_resp = _mock_response(200, {
        "choices": [{"message": {"content": '{"recipes": [{"name": "Steak"}]}'}}]
    })
    with patch("services.ai_service.requests.post", return_value=openai_resp) as mock_post:
        res = generate_structured_json("hello", provider="openai", model_tier="quality", api_key="sk-openai-123", key_type="personal")
        assert res["data"]["recipes"][0]["name"] == "Steak"
        assert res["modelUsed"] == Config.OPENAI_QUALITY_MODEL
        _, kwargs = mock_post.call_args
        assert kwargs["headers"]["Authorization"] == "Bearer sk-openai-123"
        assert kwargs["json"]["response_format"] == {"type": "json_object"}

    # 3. Anthropic (uses x-api-key + anthropic-version + strips fences)
    anthropic_resp = _mock_response(200, {
        "content": [{"type": "text", "text": '```json\n{"recipes": [{"name": "Ramen"}]}\n```'}]
    })
    with patch("services.ai_service.requests.post", return_value=anthropic_resp) as mock_post:
        res = generate_structured_json("hello", provider="anthropic", model_tier="quality", api_key="sk-ant-999", key_type="personal")
        assert res["data"]["recipes"][0]["name"] == "Ramen"
        assert res["modelUsed"] == Config.ANTHROPIC_QUALITY_MODEL
        _, kwargs = mock_post.call_args
        assert kwargs["headers"]["x-api-key"] == "sk-ant-999"
        assert "anthropic-version" in kwargs["headers"]


def test_ai_adapter_error_mapping_and_cascade_fallback():
    # Invalid key (401) -> friendly 400 AppError immediately
    with patch("services.ai_service.requests.post", return_value=_mock_response(401, text="Unauthorized")):
        with pytest.raises(AppError) as exc_info:
            test_api_key("openai", "sk-bad-key")
        assert exc_info.value.status_code == 400
        assert "OpenAI" in exc_info.value.message

    # Quota exceeded (429) -> GeminiQuotaError
    with patch("services.ai_service.requests.post", return_value=_mock_response(429, text="Rate limit")):
        with pytest.raises(GeminiQuotaError):
            generate_structured_json("hi", provider="anthropic", api_key="sk-ant-1", key_type="personal")

    # 404 on first Gemini model falls back seamlessly to second model
    fallback_ok = _mock_response(200, {"candidates": [{"content": {"parts": [{"text": '{"ok": true}'}]}}] })
    with patch("services.ai_service.requests.post", side_effect=[_mock_response(404), fallback_ok]):
        res = generate_structured_json("hi", provider="gemini", model_tier="quality", api_key="AIzaOk", key_type="personal")
        assert res["data"] == {"ok": True}
        assert res["modelUsed"] == Config.GEMINI_QUALITY_MODELS[1]


# ==============================================================================
# 3. Starter-Key Rate Limiting (Guest vs Starter vs Personal BYOK Bypass)
# ==============================================================================

def test_starter_rate_limit_enforced_for_guests_and_bypassed_for_byok(client, auth_client, sample_recipes, monkeypatch):
    monkeypatch.setattr(Config, "GUEST_AI_RATE_LIMIT", 2)
    starter_ai_limiter.reset()

    payload = {"mealCount": 2, "planPreferences": "Quick"}
    with patch("routes.api.generate_meal_plan_ai", return_value=sample_recipes):
        assert client.post("/api/meal-plan/generate", json=payload).status_code == 200
        assert client.post("/api/meal-plan/generate", json=payload).status_code == 200
        # 3rd guest request exceeds limit (429)
        third = client.post("/api/meal-plan/generate", json=payload)
        assert third.status_code == 429

        # Personal BYOK key bypasses starter rate limit completely
        monkeypatch.setattr(Config, "STARTER_AI_RATE_LIMIT", 1)
        put_resp = auth_client.put("/api/profile/ai-key", json={
            "provider": "anthropic",
            "modelTier": "fast",
            "apiKey": "sk-ant-personal-5555",
        })
        assert put_resp.status_code == 200
        for _ in range(3):
            assert auth_client.post("/api/meal-plan/generate", json=payload).status_code == 200


# ==============================================================================
# 4. Profile, Multi-Provider BYOK, Account Export & Delete API Endpoints
# ==============================================================================

def test_profile_get_and_patch_persists_display_name(auth_client):
    get_resp = auth_client.get("/api/profile")
    assert get_resp.status_code == 200
    assert get_resp.get_json()["profile"]["email"] == "testuser@gmail.com"

    patch_resp = auth_client.patch("/api/profile", json={"displayName": "Chef Alex"})
    assert patch_resp.status_code == 200
    assert patch_resp.get_json()["profile"]["displayName"] == "Chef Alex"

    me_resp = auth_client.get("/api/auth/me").get_json()
    assert me_resp["user"]["name"] == "Chef Alex"


def test_profile_byok_lifecycle_test_tier_switch_and_clear(auth_client):
    # Switching to OpenAI without a key is rejected
    bad_switch = auth_client.put("/api/profile/ai-key", json={"provider": "openai", "modelTier": "fast"})
    assert bad_switch.status_code == 400

    # Save Anthropic key + quality tier
    save_resp = auth_client.put("/api/profile/ai-key", json={
        "provider": "anthropic",
        "modelTier": "quality",
        "apiKey": "sk-ant-api03-secret-7F2A",
    })
    assert save_resp.status_code == 200
    ai_cfg = save_resp.get_json()["aiConfig"]
    assert ai_cfg["provider"] == "anthropic"
    assert ai_cfg["modelTier"] == "quality"
    assert ai_cfg["hasCustomApiKey"] is True
    assert ai_cfg["keyLast4"] == "7F2A"
    assert "sk-ant-api03-secret-7F2A" not in save_resp.get_data(as_text=True)

    # Verify encrypted at rest in user_store
    stored = get_user_store().get_user("google-sub-test-123")["aiConfig"]
    assert is_encrypted_token(stored["encryptedApiKey"])
    assert decrypt_text(stored["encryptedApiKey"]) == "sk-ant-api03-secret-7F2A"

    # Change modelTier to fast without re-entering apiKey -> preserves encrypted key
    tier_resp = auth_client.put("/api/profile/ai-key", json={"provider": "anthropic", "modelTier": "fast"})
    assert tier_resp.status_code == 200
    assert tier_resp.get_json()["aiConfig"]["modelTier"] == "fast"
    assert tier_resp.get_json()["aiConfig"]["hasCustomApiKey"] is True
    assert tier_resp.get_json()["aiConfig"]["keyLast4"] == "7F2A"

    # Live Test Key endpoint (using saved key)
    with patch("routes.api.test_api_key", return_value={"valid": True, "provider": "anthropic", "modelUsed": "claude-haiku-4-5"}) as mock_test:
        test_resp = auth_client.post("/api/profile/ai-key/test", json={})
        assert test_resp.status_code == 200
        assert test_resp.get_json()["valid"] is True
        mock_test.assert_called_once_with("anthropic", "sk-ant-api03-secret-7F2A", model_tier="fast")

    # Delete custom key -> reverts cleanly to Gemini Starter Key
    del_resp = auth_client.delete("/api/profile/ai-key")
    assert del_resp.status_code == 200
    del_ai = del_resp.get_json()["aiConfig"]
    assert del_ai["provider"] == "gemini"
    assert del_ai["hasCustomApiKey"] is False
    assert del_ai["keyLast4"] is None


def test_account_export_is_complete_and_strips_all_secrets(auth_client, sample_recipes):
    secret_key = "sk-openai-super-secret-export-check-4321"
    auth_client.put("/api/profile/ai-key", json={
        "provider": "openai",
        "modelTier": "fast",
        "apiKey": secret_key,
    })
    auth_client.post("/api/preferences", json={"allergies": "shellfish", "dinersCount": 3})
    auth_client.post("/api/recipes/favorite", json={
        "recipeName": sample_recipes[0]["name"],
        "isFavorite": True,
        "recipeObj": sample_recipes[0],
    })

    export_resp = auth_client.get("/api/account/export")
    assert export_resp.status_code == 200
    assert "attachment; filename=\"meal-planner-export-" in export_resp.headers["Content-Disposition"]

    raw_text = export_resp.get_data(as_text=True)
    assert secret_key not in raw_text
    assert "encryptedApiKey" not in raw_text

    archive = json.loads(raw_text)
    assert archive["app"] == "meal-planner"
    assert archive["profile"]["email"] == "testuser@gmail.com"
    assert archive["aiSettings"]["provider"] == "openai"
    assert archive["aiSettings"]["hasCustomApiKey"] is True
    assert archive["aiSettings"]["keyLast4"] == "4321"
    assert archive["data"]["preferences"]["allergies"] == "shellfish"
    assert sample_recipes[0]["name"] in archive["data"]["recipeLibrary"]


def test_account_delete_requires_typed_confirmation_and_purges_all_data(auth_client, sample_recipes, temp_db_path):
    from pathlib import Path

    # Seed profile, BYOK key, and recipe with a Drive docId
    auth_client.put("/api/profile/ai-key", json={
        "provider": "gemini",
        "modelTier": "fast",
        "apiKey": "AIzaSyDeleteMe9999",
    })
    recipe_with_doc = dict(sample_recipes[0], docId="drive-doc-abc")
    auth_client.post("/api/recipes/favorite", json={
        "recipeName": recipe_with_doc["name"],
        "isFavorite": True,
        "recipeObj": recipe_with_doc,
    })
    assert Path(temp_db_path).exists()
    assert get_user_store().get_user("google-sub-test-123") is not None

    # Missing or wrong confirmation must fail (400)
    assert auth_client.delete("/api/account", json={}).status_code == 400
    assert auth_client.delete("/api/account", json={"confirm": "delete"}).status_code == 400

    # Correct confirmation ("DELETE") purges DB, trashes docs when requested, deletes user_store record, clears session
    with patch("services.account_service.trash_drive_file", return_value=True) as mock_trash:
        del_resp = auth_client.delete("/api/account", json={"confirm": "DELETE", "deleteDriveDocs": True})
    assert del_resp.status_code == 200
    data = del_resp.get_json()
    assert data["success"] is True
    assert data["userRecordDeleted"] is True
    assert data["driveDbDeleted"] is True
    assert data["trashedDocCount"] == 1
    mock_trash.assert_called_once()

    assert not Path(temp_db_path).exists()
    assert get_user_store().get_user("google-sub-test-123") is None
    assert auth_client.get("/api/auth/me").get_json()["authenticated"] is False


@pytest.mark.parametrize(
    "method,path,payload",
    [
        ("GET", "/api/profile", None),
        ("PATCH", "/api/profile", {"displayName": "Hacker"}),
        ("PUT", "/api/profile/ai-key", {"provider": "openai", "apiKey": "sk-123"}),
        ("POST", "/api/profile/ai-key/test", {"provider": "openai", "apiKey": "sk-123"}),
        ("DELETE", "/api/profile/ai-key", None),
        ("GET", "/api/account/export", None),
        ("DELETE", "/api/account", {"confirm": "DELETE"}),
    ],
)
def test_phase2_endpoints_require_authentication(client, method, path, payload):
    fn = getattr(client, method.lower())
    resp = fn(path, json=payload) if payload is not None else fn(path)
    assert resp.status_code == 401
