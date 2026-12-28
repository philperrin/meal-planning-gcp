"""
REST API Blueprint.
Implements MHDV standard baseline endpoints (/api/health, /api/auth/*, /api/profile*, /api/account/*)
and Meal Planning domain REST endpoints (/api/*) with strict auth guards,
Firestore user metadata persistence, Multi-Provider BYOK AI, and starter-key rate limiting.
"""

import copy
import json
import logging
from datetime import datetime, timezone
from typing import Dict, Any, List, Optional, Tuple
from flask import Blueprint, Response, abort, redirect, request, jsonify, session, url_for
from werkzeug.exceptions import HTTPException

from config import Config
from core.auth import (
    SESSION_PERSONAL_KEY,
    SESSION_PERSONAL_KEY_LAST4,
    SESSION_USER_KEY,
    clear_session_auth,
    get_current_user,
    get_user_credentials,
    is_authenticated,
    is_dev_mock_auth_enabled,
    login_dev_mock_user,
    require_auth,
    require_credentials,
)
from core.config_keys import get_default_db
from core.crypto import CryptoError, decrypt_text, encrypt_text, is_encrypted_token
from core.exceptions import AppError, GeminiError, GeminiQuotaError, StorageError
from core.rate_limit import enforce_starter_ai_rate_limit
from services.account_service import build_account_export, delete_user_account
from services.ai_service import (
    generate_meal_plan_unified,
    interpret_imported_recipe_unified,
    reroll_single_recipe_unified,
    test_api_key,
)
from services.calendar_service import schedule_approved_meals
from services.docs_service import create_recipe_doc
from services.drive_service import trash_drive_file
from services.storage_service import get_storage_provider, delete_recipes_from_db
from services.user_store import (
    VALID_MODEL_TIERS,
    VALID_PROVIDERS,
    default_ai_config,
    get_user_store,
)


logger = logging.getLogger(__name__)

api_bp = Blueprint("api", __name__, url_prefix="/api")


def _get_client_ip() -> str:
    forwarded = request.headers.get("X-Forwarded-For", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.remote_addr or "unknown"


def _get_current_uid() -> Optional[str]:
    user = get_current_user()
    if not user:
        return None
    uid = user.get("uid") or user.get("email")
    return str(uid) if uid else None


def _get_stored_user_ai_config(uid: Optional[str]) -> Dict[str, Any]:
    """Loads StoredAiConfig from Firestore/LocalUserStore (with fallback to default)."""
    if not uid:
        return default_ai_config()
    try:
        user_doc = get_user_store().get_user(uid)
        if user_doc and isinstance(user_doc.get("aiConfig"), dict):
            return user_doc["aiConfig"]
    except Exception as exc:
        logger.warning(f"Failed loading user aiConfig from user_store for uid={uid}: {exc}")
    return default_ai_config()


def _resolve_effective_ai_config() -> Tuple[str, str, str, str, Optional[str]]:
    """
    Resolves (provider, model_tier, api_key, key_type, key_last4) using Hybrid BYOK:
      1. Authenticated user's encrypted `users/{uid}.aiConfig` in Firestore/LocalUserStore
      2. Legacy session personal key fallback (if present)
      3. Server-side shared Gemini starter key (`Config.GEMINI_API_KEY`)
    """
    uid = _get_current_uid()
    stored_cfg = _get_stored_user_ai_config(uid)
    provider = stored_cfg.get("provider", "gemini")
    if provider not in VALID_PROVIDERS:
        provider = "gemini"
    model_tier = stored_cfg.get("modelTier", "fast")
    if model_tier not in VALID_MODEL_TIERS:
        model_tier = "fast"

    encrypted = stored_cfg.get("encryptedApiKey")
    if encrypted and is_encrypted_token(encrypted):
        try:
            personal_key = decrypt_text(encrypted).strip()
            if personal_key:
                last4 = stored_cfg.get("keyLast4") or (personal_key[-4:] if len(personal_key) >= 4 else personal_key)
                return provider, model_tier, personal_key, "personal", last4
        except CryptoError as exc:
            logger.warning(f"Unable to decrypt stored BYOK key for uid={uid}: {exc}")

    # Legacy session fallback (if set prior to Phase 2)
    raw_sess = session.get(SESSION_PERSONAL_KEY)
    if raw_sess and isinstance(raw_sess, str):
        try:
            sess_key = decrypt_text(raw_sess).strip() if is_encrypted_token(raw_sess) else raw_sess.strip()
            if sess_key:
                last4 = session.get(SESSION_PERSONAL_KEY_LAST4) or (sess_key[-4:] if len(sess_key) >= 4 else sess_key)
                return "gemini", model_tier, sess_key, "personal", last4
        except CryptoError:
            session.pop(SESSION_PERSONAL_KEY, None)
            session.pop(SESSION_PERSONAL_KEY_LAST4, None)

    shared_key = Config.GEMINI_API_KEY.strip()
    if shared_key:
        return "gemini", model_tier, shared_key, "shared", None

    return provider, model_tier, "", "none", None


def get_effective_api_key() -> Tuple[str, str]:
    """Backward-compatible helper returning (api_key, key_type)."""
    _, _, api_key, key_type, _ = _resolve_effective_ai_config()
    return api_key, key_type


def get_public_ai_config() -> Dict[str, Any]:
    """Returns canonical MHDV PublicAiConfig (never contains raw or encrypted keys)."""
    provider, model_tier, _, key_type, key_last4 = _resolve_effective_ai_config()
    has_custom = key_type == "personal"
    return {
        "provider": provider if has_custom else "gemini",
        "modelTier": model_tier,
        "hasCustomApiKey": has_custom,
        "keyLast4": key_last4 if has_custom else None,
        "mode": "hybrid_starter",
        "starterKeyAvailable": bool(Config.GEMINI_API_KEY.strip()),
    }


# Thin delegation hooks preserving test patch points (`routes.api.generate_meal_plan_ai`, etc.)
def generate_meal_plan_ai(**kwargs):
    return generate_meal_plan_unified(**kwargs)


def reroll_single_recipe_ai(**kwargs):
    return reroll_single_recipe_unified(**kwargs)


def interpret_imported_recipe_ai(**kwargs):
    return interpret_imported_recipe_unified(**kwargs)


@api_bp.errorhandler(AppError)
def handle_app_error(e: AppError):
    return jsonify({"success": False, "error": e.message}), e.status_code


@api_bp.errorhandler(HTTPException)
def handle_http_exception(e: HTTPException):
    return jsonify({"success": False, "error": e.description}), e.code


@api_bp.errorhandler(Exception)
def handle_general_exception(e: Exception):
    logger.exception("Unhandled error in API route")
    return jsonify({"success": False, "error": "An unexpected server error occurred."}), 500


# ==============================================================================
# MHDV Standard Operational, Auth, Profile, BYOK & Account Endpoints
# ==============================================================================

@api_bp.route("/health", methods=["GET"])
def health_check():
    """Unauthenticated Cloud Run health check."""
    return jsonify({
        "status": "ok",
        "appEnv": Config.APP_ENV,
        "version": Config.APP_VERSION,
        "schemaVersion": Config.SCHEMA_VERSION,
    })


@api_bp.route("/auth/google", methods=["GET"])
def auth_google():
    """Standard MHDV OAuth initiation alias redirecting to /auth/login."""
    return redirect(url_for("views.auth_login"))


@api_bp.route("/auth/me", methods=["GET"])
def auth_me():
    """Returns current session state, app environment metadata, user profile, and PublicAiConfig."""
    authenticated = is_authenticated()
    user = get_current_user() if authenticated else None
    if authenticated and user:
        uid = _get_current_uid()
        if uid:
            stored = get_user_store().get_user(uid)
            if stored and stored.get("displayName"):
                user = dict(user)
                user["name"] = stored["displayName"]
    return jsonify({
        "authenticated": authenticated,
        "appEnv": Config.APP_ENV,
        "version": Config.APP_VERSION,
        "schemaVersion": Config.SCHEMA_VERSION,
        "devMockAuthEnabled": is_dev_mock_auth_enabled(),
        "user": user,
        "aiConfig": get_public_ai_config(),
    })


@api_bp.route("/auth/logout", methods=["POST"])
def api_auth_logout():
    """Clears the user's session cookie (CSRF-safe POST logout)."""
    clear_session_auth()
    return jsonify({"success": True})


@api_bp.route("/auth/dev-login", methods=["POST"])
def api_auth_dev_login():
    """
    Local-only mock authentication endpoint.
    Strictly returns 404 unless DEV_MOCK_AUTH=true AND APP_ENV == 'local'.
    """
    if not is_dev_mock_auth_enabled():
        abort(404)
    profile = login_dev_mock_user()
    return jsonify({
        "success": True,
        "authenticated": True,
        "user": profile,
    })


@api_bp.route("/profile", methods=["GET"])
def get_profile():
    """Returns personal profile details, non-secret AI config, and integration summary."""
    require_auth()
    user = get_current_user() or {}
    uid = _get_current_uid()
    if not uid:
        raise AppError("Unable to determine signed-in user identity.", status_code=401)

    user_doc = get_user_store().ensure_user(
        uid=uid,
        email=user.get("email", ""),
        display_name=user.get("name", ""),
        photo_url=user.get("picture"),
    )

    return jsonify({
        "success": True,
        "profile": {
            "uid": uid,
            "email": user_doc.get("email") or user.get("email", ""),
            "displayName": user_doc.get("displayName") or user.get("name", ""),
            "photoUrl": user_doc.get("photoUrl") or user.get("picture"),
            "createdAt": user_doc.get("createdAt"),
            "updatedAt": user_doc.get("updatedAt"),
            "lastLoginAt": user_doc.get("lastLoginAt"),
            "loginCount": user_doc.get("loginCount", 1),
        },
        "aiConfig": get_public_ai_config(),
    })


@api_bp.route("/profile", methods=["PATCH"])
def update_profile():
    """Updates editable personal profile fields (displayName)."""
    require_auth()
    user = get_current_user() or {}
    uid = _get_current_uid()
    if not uid:
        raise AppError("Unable to determine signed-in user identity.", status_code=401)

    payload = request.get_json() or {}
    display_name = payload.get("displayName")
    if display_name is not None:
        display_name = str(display_name).strip()
        if not display_name:
            raise AppError("Display name cannot be empty.", status_code=400)
        if len(display_name) > 120:
            raise AppError("Display name must be 120 characters or fewer.", status_code=400)

    user_doc = get_user_store().update_profile(
        uid=uid,
        display_name=display_name,
        email=user.get("email", ""),
        photo_url=user.get("picture"),
    )

    # Keep cached session display name in sync
    if isinstance(session.get(SESSION_USER_KEY), dict) and user_doc.get("displayName"):
        updated_sess_user = dict(session[SESSION_USER_KEY])
        updated_sess_user["name"] = user_doc["displayName"]
        session[SESSION_USER_KEY] = updated_sess_user
        session.modified = True

    return jsonify({
        "success": True,
        "profile": {
            "uid": uid,
            "email": user_doc.get("email", ""),
            "displayName": user_doc.get("displayName", ""),
            "photoUrl": user_doc.get("photoUrl"),
            "createdAt": user_doc.get("createdAt"),
            "updatedAt": user_doc.get("updatedAt"),
            "lastLoginAt": user_doc.get("lastLoginAt"),
            "loginCount": user_doc.get("loginCount", 1),
        },
    })


@api_bp.route("/profile/ai-key", methods=["PUT"])
def save_profile_ai_key():
    """
    Encrypts (AES-256-GCM) and persists Multi-Provider BYOK config in `users/{uid}.aiConfig`.
    Supports switching provider (`gemini` | `openai` | `anthropic`), modelTier (`fast` | `quality`),
    and saving or keeping an encrypted personal API key.
    """
    require_auth()
    user = get_current_user() or {}
    uid = _get_current_uid()
    if not uid:
        raise AppError("Unable to determine signed-in user identity.", status_code=401)

    payload = request.get_json() or {}
    provider = str(payload.get("provider", "gemini")).strip().lower()
    model_tier = str(payload.get("modelTier", "fast")).strip().lower()
    raw_key = str(payload.get("apiKey", "") or "").strip()

    if provider not in VALID_PROVIDERS:
        raise AppError(f"Unsupported AI provider '{provider}'. Choose gemini, openai, or anthropic.", status_code=400)
    if model_tier not in VALID_MODEL_TIERS:
        raise AppError("Unsupported model tier. Choose fast or quality.", status_code=400)

    store = get_user_store()
    existing = _get_stored_user_ai_config(uid)
    existing_has_key = bool(existing.get("encryptedApiKey"))
    same_provider = existing.get("provider") == provider

    if raw_key:
        encrypted_key = encrypt_text(raw_key)
        key_last4 = raw_key[-4:] if len(raw_key) >= 4 else raw_key
        store.update_ai_config(
            uid=uid,
            provider=provider,
            model_tier=model_tier,
            encrypted_api_key=encrypted_key,
            key_last4=key_last4,
            email=user.get("email", ""),
            display_name=user.get("name", ""),
        )
    elif same_provider and existing_has_key:
        # Updating modelTier while keeping existing encrypted key
        store.update_ai_config(
            uid=uid,
            provider=provider,
            model_tier=model_tier,
            encrypted_api_key=None,
            key_last4=None,
            keep_existing_key=True,
            email=user.get("email", ""),
            display_name=user.get("name", ""),
        )
    elif provider == "gemini" and not existing_has_key:
        # Updating modelTier on starter Gemini mode
        store.update_ai_config(
            uid=uid,
            provider="gemini",
            model_tier=model_tier,
            encrypted_api_key=None,
            key_last4=None,
            email=user.get("email", ""),
            display_name=user.get("name", ""),
        )
    else:
        raise AppError(
            f"Please enter your {provider.capitalize()} API key when switching to {provider.capitalize()}.",
            status_code=400,
        )

    # Clear legacy session key once persisted in user_store
    session.pop(SESSION_PERSONAL_KEY, None)
    session.pop(SESSION_PERSONAL_KEY_LAST4, None)
    session.modified = True

    public_ai = get_public_ai_config()
    return jsonify({
        "success": True,
        "aiConfig": public_ai,
    })


@api_bp.route("/profile/ai-key/test", methods=["POST"])
def test_profile_ai_key():
    """Performs a lightweight live test against Google Gemini, OpenAI, or Anthropic."""
    require_auth()
    payload = request.get_json() or {}
    provider = str(payload.get("provider", "")).strip().lower()
    model_tier = str(payload.get("modelTier", "")).strip().lower()
    candidate_key = str(payload.get("apiKey", "") or "").strip()

    if candidate_key:
        target_provider = provider or "gemini"
        target_tier = model_tier or "fast"
        if target_provider not in VALID_PROVIDERS:
            raise AppError("Unsupported AI provider.", status_code=400)
        if target_tier not in VALID_MODEL_TIERS:
            target_tier = "fast"
        result = test_api_key(target_provider, candidate_key, model_tier=target_tier)
        return jsonify({"success": True, **result})

    # Test already-saved personal key
    eff_provider, eff_tier, eff_key, key_type, _ = _resolve_effective_ai_config()
    if key_type != "personal" or not eff_key:
        raise AppError("No personal API key is saved yet. Paste an API key to test it.", status_code=400)

    target_provider = provider if provider in VALID_PROVIDERS else eff_provider
    target_tier = model_tier if model_tier in VALID_MODEL_TIERS else eff_tier
    result = test_api_key(target_provider, eff_key, model_tier=target_tier)
    return jsonify({"success": True, **result})


@api_bp.route("/profile/ai-key", methods=["DELETE"])
def delete_profile_ai_key():
    """Removes the user's saved BYOK key and reverts to Hybrid Starter Key mode."""
    require_auth()
    user = get_current_user() or {}
    uid = _get_current_uid()
    if uid:
        get_user_store().clear_ai_key(
            uid=uid,
            email=user.get("email", ""),
            display_name=user.get("name", ""),
        )
    session.pop(SESSION_PERSONAL_KEY, None)
    session.pop(SESSION_PERSONAL_KEY_LAST4, None)
    session.modified = True

    public_ai = get_public_ai_config()
    return jsonify({
        "success": True,
        "aiConfig": public_ai,
    })


@api_bp.route("/account/export", methods=["GET"])
def export_account_data():
    """Downloads a complete, sanitized JSON archive of the user's profile and meal planning data."""
    creds = require_auth()
    user = get_current_user() or {}
    uid = _get_current_uid()
    if not uid:
        raise AppError("Unable to determine signed-in user identity.", status_code=401)

    archive = build_account_export(uid=uid, user_profile=user, credentials=creds)
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    filename = f"meal-planner-export-{today}.json"

    return Response(
        json.dumps(archive, indent=2, ensure_ascii=False),
        mimetype="application/json",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@api_bp.route("/account", methods=["DELETE"])
def delete_account():
    """
    Permanently deletes the user's account and associated data.
    Requires explicit typed confirmation: {"confirm": "DELETE"}.
    """
    creds = require_auth()
    uid = _get_current_uid()
    if not uid:
        raise AppError("Unable to determine signed-in user identity.", status_code=401)

    payload = request.get_json(silent=True) or {}
    if str(payload.get("confirm", "")).strip() != "DELETE":
        raise AppError('Account deletion requires confirmation: send {"confirm": "DELETE"}.', status_code=400)

    delete_drive_docs = bool(payload.get("deleteDriveDocs", False))
    result = delete_user_account(uid=uid, credentials=creds, delete_drive_docs=delete_drive_docs)
    clear_session_auth()

    return jsonify({"success": True, **result})


# ==============================================================================
# Meal Planning Domain Endpoints
# ==============================================================================

@api_bp.route("/data", methods=["GET"])
def load_app_data():
    """Loads database contents, preferences, active plan, and API key status."""
    authenticated = is_authenticated()
    if authenticated:
        creds = get_user_credentials()
        storage = get_storage_provider(creds)
        db = storage.load_db()
    else:
        db = get_default_db()

    _, _, _, key_type, _ = _resolve_effective_ai_config()
    public_ai = get_public_ai_config()

    return jsonify({
        "success": True,
        "db": db,
        "appEnv": Config.APP_ENV,
        "appVersion": Config.APP_VERSION,
        "schemaVersion": Config.SCHEMA_VERSION,
        "dbVersionInfo": {
            "appVersion": db.get("appVersion", "Legacy / Unversioned"),
            "schemaVersion": db.get("schemaVersion", 1),
            "lastUpdated": db.get("lastUpdated"),
            "isMatch": (
                db.get("appVersion") == Config.APP_VERSION
                and db.get("schemaVersion") == Config.SCHEMA_VERSION
            )
        },
        "hasApiKey": key_type != "none",
        "aiConfig": public_ai,
        "apiKeyStatus": {
            "hasPersonalKey": public_ai["hasCustomApiKey"],
            "hasSharedKey": public_ai["starterKeyAvailable"],
            "activeKeyType": key_type,
            "keyLast4": public_ai["keyLast4"],
        },
        "authenticated": authenticated
    })


@api_bp.route("/preferences", methods=["POST"])
def save_preferences():
    """Saves updated user preferences (authenticated users only)."""
    creds = require_auth()
    payload = request.get_json() or {}
    storage = get_storage_provider(creds)
    db = storage.load_db()

    pref_data = payload.get("preferences", payload)

    db["preferences"] = {
        "allergies": pref_data.get("allergies", ""),
        "dietaryPreferences": pref_data.get("dietaryPreferences", ""),
        "cuisinePreferences": pref_data.get("cuisinePreferences", {}) if isinstance(pref_data.get("cuisinePreferences"), dict) else {},
        "dinersCount": int(pref_data.get("dinersCount", 4)),
        "defaultMealTime": pref_data.get("defaultMealTime", "5:30pm"),
        "defaultGroceryTime": pref_data.get("defaultGroceryTime", "10:00am"),
        "skipWelcomePage": bool(pref_data.get("skipWelcomePage", False)),
        "pantryIngredients": pref_data.get("pantryIngredients", db.get("preferences", {}).get("pantryIngredients", []))
    }

    storage.save_db(db)
    return jsonify({"success": True, "db": db})


@api_bp.route("/preferences/skip-welcome", methods=["POST"])
def set_skip_welcome():
    """Quick update for the skip welcome page preference (authenticated users only)."""
    creds = require_auth()
    payload = request.get_json() or {}
    skip = bool(payload.get("skip", False))
    storage = get_storage_provider(creds)
    db = storage.load_db()

    if "preferences" not in db:
        db["preferences"] = {}
    db["preferences"]["skipWelcomePage"] = skip

    storage.save_db(db)
    return jsonify({"success": True, "skipWelcomePage": skip})


@api_bp.route("/settings/api-key", methods=["POST"])
def save_api_key():
    """Legacy Gemini API key route — persists encrypted key in user_store until Phase 3 UI migrates to /api/profile/ai-key."""
    require_auth()
    user = get_current_user() or {}
    uid = _get_current_uid()
    payload = request.get_json() or {}
    key = str(payload.get("apiKey", "")).strip()
    if not key:
        raise AppError("API key cannot be empty.")

    encrypted = encrypt_text(key)
    last4 = key[-4:] if len(key) >= 4 else key
    if uid:
        get_user_store().update_ai_config(
            uid=uid,
            provider="gemini",
            model_tier="fast",
            encrypted_api_key=encrypted,
            key_last4=last4,
            email=user.get("email", ""),
            display_name=user.get("name", ""),
        )
    else:
        session[SESSION_PERSONAL_KEY] = encrypted
        session[SESSION_PERSONAL_KEY_LAST4] = last4
        session.modified = True

    public_ai = get_public_ai_config()
    return jsonify({
        "success": True,
        "aiConfig": public_ai,
        "apiKeyStatus": {
            "hasPersonalKey": True,
            "hasSharedKey": public_ai["starterKeyAvailable"],
            "activeKeyType": "personal",
            "keyLast4": public_ai["keyLast4"],
        }
    })


@api_bp.route("/settings/api-key", methods=["DELETE"])
def delete_api_key():
    """Legacy Gemini API key delete route — clears personal key from user_store & session."""
    require_auth()
    user = get_current_user() or {}
    uid = _get_current_uid()
    if uid:
        get_user_store().clear_ai_key(
            uid=uid,
            email=user.get("email", ""),
            display_name=user.get("name", ""),
        )
    session.pop(SESSION_PERSONAL_KEY, None)
    session.pop(SESSION_PERSONAL_KEY_LAST4, None)
    session.modified = True

    _, _, _, key_type, _ = _resolve_effective_ai_config()
    public_ai = get_public_ai_config()
    return jsonify({
        "success": True,
        "aiConfig": public_ai,
        "apiKeyStatus": {
            "hasPersonalKey": False,
            "hasSharedKey": public_ai["starterKeyAvailable"],
            "activeKeyType": key_type,
            "keyLast4": None,
        }
    })


@api_bp.route("/meal-plan/generate", methods=["POST"])
def generate_meal_plan():
    """Generates dinner meal plan incorporating locked dishes, reused favorites, and Multi-Provider AI."""
    payload = request.get_json() or {}
    meal_count = int(payload.get("mealCount", 4))
    plan_preferences = str(payload.get("planPreferences", "")).strip()
    reused_recipe_names = payload.get("reusedRecipeNames", []) or []
    selected_tags = payload.get("selectedTags", []) or []
    locked_indices = payload.get("lockedIndices", []) or []
    pantry_ingredients = payload.get("pantryIngredients", []) or []

    authenticated = is_authenticated()
    if authenticated:
        creds = get_user_credentials()
        storage = get_storage_provider(creds)
        db = storage.load_db()
    else:
        creds = None
        storage = None
        db = get_default_db()

    prefs = db.get("preferences", {})
    recipe_library = db.get("recipeLibrary", {})
    existing_plan_recipes = (db.get("mealPlan", {}) or {}).get("recipes", []) or []

    # 1. Resolve locked recipes
    locked_map: Dict[int, Dict[str, Any]] = {}
    locked_names = []
    for idx in locked_indices:
        try:
            num_idx = int(idx)
            if 0 <= num_idx < len(existing_plan_recipes) and num_idx < meal_count:
                rec = existing_plan_recipes[num_idx]
                if rec and rec.get("name"):
                    locked_map[num_idx] = rec
                    locked_names.append(rec["name"])
        except ValueError:
            continue

    # 2. Resolve reused recipes
    resolved_reused = []
    for r_name in reused_recipe_names:
        cached = recipe_library.get(r_name)
        if cached:
            cloned = copy.deepcopy(cached)
            orig_diners = int(cloned.get("originalDiners", prefs.get("dinersCount", 4)) or 4)
            curr_diners = int(prefs.get("dinersCount", 4) or 4)
            if orig_diners != curr_diners and "ingredients" in cloned:
                for ing in cloned["ingredients"]:
                    if isinstance(ing.get("amount"), (int, float)):
                        ing["amount"] = round(ing["amount"] * curr_diners / orig_diners, 2)
            cloned["isReused"] = True
            resolved_reused.append(cloned)

    max_reused_slots = max(0, meal_count - len(locked_map))
    reused_to_include = resolved_reused[:max_reused_slots]
    remaining_count = meal_count - (len(locked_map) + len(reused_to_include))

    newly_generated: List[Dict[str, Any]] = []
    if remaining_count > 0:
        provider, model_tier, api_key, key_type, _ = _resolve_effective_ai_config()
        if not api_key:
            raise AppError("AI API key is not configured. Please supply an API key in Profile & Settings.")

        enforce_starter_ai_rate_limit(
            key_type=key_type,
            authenticated=authenticated,
            uid=_get_current_uid(),
            client_ip=_get_client_ip(),
        )

        avoid_names = [r["name"] for r in reused_to_include if r.get("name")]
        for name in locked_names:
            if name not in avoid_names:
                avoid_names.append(name)

        newly_generated = generate_meal_plan_ai(
            remaining_count=remaining_count,
            preferences=prefs,
            plan_preferences=plan_preferences,
            selected_tags=selected_tags,
            avoid_names=avoid_names,
            pantry_ingredients=pantry_ingredients,
            provider=provider,
            model_tier=model_tier,
            api_key=api_key,
            key_type=key_type,
        )

    # 3. Merge locked recipes in place, fill empty slots with reused + newly generated
    pool = reused_to_include + newly_generated
    final_recipes: List[Dict[str, Any]] = []
    pool_idx = 0

    for i in range(meal_count):
        if i in locked_map:
            final_recipes.append(locked_map[i])
        elif pool_idx < len(pool):
            final_recipes.append(pool[pool_idx])
            pool_idx += 1

    db["mealPlan"] = {
        "recipes": final_recipes,
        "approved": False,
        "selectedTags": selected_tags,
        "pantryIngredients": pantry_ingredients,
        "lockedIndices": list(locked_map.keys()),
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "executionResult": None
    }
    db["preferences"]["pantryIngredients"] = pantry_ingredients

    if authenticated and storage:
        gen_date = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        for recipe in final_recipes:
            if recipe and recipe.get("name") and recipe["name"] not in recipe_library:
                recipe_library[recipe["name"]] = {
                    "name": recipe["name"],
                    "description": recipe.get("description", ""),
                    "prepTime": recipe.get("prepTime", "15m"),
                    "cookTime": recipe.get("cookTime", "20m"),
                    "ingredients": recipe.get("ingredients", []),
                    "instructions": recipe.get("instructions", []),
                    "docUrl": recipe.get("docUrl", recipe.get("url", "")),
                    "docId": recipe.get("docId", recipe.get("fileId", "")),
                    "originalDiners": prefs.get("dinersCount", 4),
                    "lastScheduledDate": recipe.get("lastScheduledDate", recipe.get("date", gen_date))
                }
        db["recipeLibrary"] = recipe_library
        storage.save_db(db)

    return jsonify({"success": True, "db": db})


@api_bp.route("/meal-plan/reroll", methods=["POST"])
def reroll_single_recipe():
    """Rerolls a single dish in the active meal plan (supports ephemeral Guest Mode)."""
    payload = request.get_json() or {}
    target_index = int(payload.get("targetIndex", 0))
    existing_recipes = payload.get("existingRecipes", []) or []
    plan_preferences = str(payload.get("planPreferences", "")).strip()
    selected_tags = payload.get("selectedTags", []) or []
    pantry_ingredients = payload.get("pantryIngredients", []) or []

    authenticated = is_authenticated()
    if authenticated:
        creds = get_user_credentials()
        storage = get_storage_provider(creds)
        db = storage.load_db()
    else:
        creds = None
        storage = None
        db = get_default_db()

    prefs = db.get("preferences", {})

    provider, model_tier, api_key, key_type, _ = _resolve_effective_ai_config()
    if not api_key:
        raise AppError("AI API key is not configured. Please supply an API key in Profile & Settings.")

    enforce_starter_ai_rate_limit(
        key_type=key_type,
        authenticated=authenticated,
        uid=_get_current_uid(),
        client_ip=_get_client_ip(),
    )

    new_recipe = reroll_single_recipe_ai(
        target_index=target_index,
        existing_recipes=existing_recipes,
        preferences=prefs,
        plan_preferences=plan_preferences,
        selected_tags=selected_tags,
        pantry_ingredients=pantry_ingredients,
        provider=provider,
        model_tier=model_tier,
        api_key=api_key,
        key_type=key_type,
    )

    if not db.get("mealPlan"):
        db["mealPlan"] = {"recipes": [], "approved": False, "generatedAt": datetime.now(timezone.utc).isoformat()}
    if "recipes" not in db["mealPlan"]:
        db["mealPlan"]["recipes"] = []

    plan_recipes = db["mealPlan"]["recipes"]
    if target_index < len(plan_recipes):
        plan_recipes[target_index] = new_recipe
    else:
        plan_recipes.append(new_recipe)

    if authenticated and storage:
        if "recipeLibrary" not in db:
            db["recipeLibrary"] = {}
        db["recipeLibrary"][new_recipe["name"]] = {
            "name": new_recipe["name"],
            "description": new_recipe.get("description", ""),
            "prepTime": new_recipe.get("prepTime", "15m"),
            "cookTime": new_recipe.get("cookTime", "20m"),
            "ingredients": new_recipe.get("ingredients", []),
            "instructions": new_recipe.get("instructions", []),
            "docUrl": "",
            "docId": "",
            "originalDiners": prefs.get("dinersCount", 4),
            "lastScheduledDate": datetime.now(timezone.utc).strftime("%Y-%m-%d")
        }
        storage.save_db(db)

    return jsonify({
        "success": True,
        "newRecipe": new_recipe,
        "targetIndex": target_index,
        "db": db
    })


@api_bp.route("/meal-plan/active", methods=["PUT"])
def save_active_meal_plan():
    """Saves reordered or edited recipes array in active plan (authenticated users only)."""
    creds = require_auth()
    payload = request.get_json() or {}
    recipes_list = payload.get("recipes", [])
    if not isinstance(recipes_list, list):
        raise AppError("Invalid recipes list format.")

    storage = get_storage_provider(creds)
    db = storage.load_db()

    if not db.get("mealPlan"):
        db["mealPlan"] = {"generatedAt": datetime.now(timezone.utc).isoformat(), "approved": False, "recipes": []}

    db["mealPlan"]["recipes"] = recipes_list

    if "recipeLibrary" not in db:
        db["recipeLibrary"] = {}
    for r in recipes_list:
        if r and r.get("name") and r["name"] not in db["recipeLibrary"]:
            db["recipeLibrary"][r["name"]] = {
                "name": r["name"],
                "description": r.get("description", ""),
                "prepTime": r.get("prepTime", "15m"),
                "cookTime": r.get("cookTime", "20m"),
                "ingredients": r.get("ingredients", []),
                "instructions": r.get("instructions", []),
                "docUrl": r.get("docUrl", r.get("url", "")),
                "docId": r.get("docId", r.get("fileId", "")),
                "originalDiners": db.get("preferences", {}).get("dinersCount", 4),
                "lastScheduledDate": r.get("lastScheduledDate", datetime.now(timezone.utc).strftime("%Y-%m-%d"))
            }

    storage.save_db(db)
    return jsonify({"success": True, "db": db})


@api_bp.route("/meal-plan/approve", methods=["POST"])
def approve_meal_plan():
    """Executes Calendar scheduling and grocery list generation for approved plan."""
    payload = request.get_json() or {}
    approved_meals = payload.get("approvedMealsWithDates", [])
    if not approved_meals:
        raise AppError("Please approve at least one recipe.")

    creds = require_credentials()
    storage = get_storage_provider(creds)
    db = storage.load_db()

    meal_plan = db.get("mealPlan")
    if not meal_plan or not meal_plan.get("recipes"):
        raise AppError("No active meal plan found to approve.")

    exec_result = schedule_approved_meals(
        approved_meals_with_dates=approved_meals,
        all_recipes=meal_plan["recipes"],
        preferences=db.get("preferences", {}),
        credentials=creds
    )

    library = db.get("recipeLibrary", {})
    for item in approved_meals:
        name = item.get("name")
        date_val = item.get("date")
        if name in library:
            library[name]["lastScheduledDate"] = date_val

    db["mealPlan"]["approved"] = True
    db["mealPlan"]["executionResult"] = exec_result
    db["mealPlan"]["shoppingList"] = exec_result.get("shoppingList", [])

    storage.save_db(db)
    return jsonify({"success": True, "db": db})


@api_bp.route("/recipes/create-doc", methods=["POST"])
def create_doc_endpoint():
    """Generates an on-demand Google Doc for a recipe in the user's Drive."""
    payload = request.get_json() or {}
    recipe_name = str(payload.get("recipeName", "")).strip()
    if not recipe_name:
        raise AppError("Recipe name is required.")

    creds = require_credentials()
    storage = get_storage_provider(creds)
    db = storage.load_db()

    library = db.get("recipeLibrary", {})
    recipe = library.get(recipe_name)
    if not recipe:
        raise AppError(f"Recipe '{recipe_name}' not found in library.")

    diners = db.get("preferences", {}).get("dinersCount", 4)
    doc_result = create_recipe_doc(recipe_name, recipe, diners, creds)

    recipe["docUrl"] = doc_result["docUrl"]
    recipe["docId"] = doc_result["docId"]
    library[recipe_name] = recipe
    db["recipeLibrary"] = library

    storage.save_db(db)
    return jsonify(doc_result)


@api_bp.route("/recipes/history", methods=["GET"])
def get_recipe_history():
    """Retrieves up to 50 scheduled recipes and 50 top-rated favorites (authenticated users only)."""
    creds = require_auth()
    storage = get_storage_provider(creds)
    db = storage.load_db()

    ratings_map = db.get("recipeRatings", {}) or {}
    library = db.get("recipeLibrary", {}) or {}

    all_recipes = []
    for r_name, item in library.items():
        if not isinstance(item, dict):
            continue
        rating_info = ratings_map.get(r_name, {})
        is_fav = bool(rating_info.get("isFavorite") or (rating_info.get("rating", 0) > 0))
        r_rating = 5 if is_fav else rating_info.get("rating", 0)

        sched_ts = 0
        last_sched = item.get("lastScheduledDate")
        if last_sched:
            try:
                parts = [int(p) for p in str(last_sched).split("-")]
                sched_ts = datetime(parts[0], parts[1], parts[2]).timestamp()
            except Exception:
                pass

        all_recipes.append({
            "name": item.get("name", r_name),
            "date": item.get("lastScheduledDate", "Previously Planned"),
            "description": item.get("description", ""),
            "prepTime": item.get("prepTime", ""),
            "cookTime": item.get("cookTime", ""),
            "url": item.get("docUrl", ""),
            "docUrl": item.get("docUrl", ""),
            "fileId": item.get("docId", ""),
            "isFavorite": is_fav,
            "rating": r_rating,
            "scheduledTime": sched_ts
        })

    history_list = sorted(all_recipes, key=lambda x: x["scheduledTime"], reverse=True)
    favorites_list = [r for r in all_recipes if r["isFavorite"] or r["rating"] > 0]
    favorites_list = sorted(favorites_list, key=lambda x: (x["rating"], x["scheduledTime"]), reverse=True)

    return jsonify({
        "success": True,
        "history": history_list[:50],
        "favorites": favorites_list[:50],
        "ratings": ratings_map,
        "library": library
    })


@api_bp.route("/recipes/favorite", methods=["POST"])
def toggle_favorite():
    """Toggles bookmark status and caches structured recipe in library (authenticated users only)."""
    creds = require_auth()
    payload = request.get_json() or {}
    recipe_name = str(payload.get("recipeName", "")).strip()
    if not recipe_name:
        raise AppError("Recipe name is required.")
    is_favorite = bool(payload.get("isFavorite", False))
    recipe_obj = payload.get("recipeObj")

    storage = get_storage_provider(creds)
    db = storage.load_db()

    if "recipeRatings" not in db:
        db["recipeRatings"] = {}
    if "recipeLibrary" not in db:
        db["recipeLibrary"] = {}

    db["recipeRatings"][recipe_name] = {
        "isFavorite": is_favorite,
        "rating": 5 if is_favorite else 0,
        "favoritedAt": datetime.now(timezone.utc).isoformat()
    }

    if recipe_obj and isinstance(recipe_obj, dict):
        db["recipeLibrary"][recipe_name] = {
            "name": recipe_obj.get("name", recipe_name),
            "description": recipe_obj.get("description", ""),
            "prepTime": recipe_obj.get("prepTime", "20 mins"),
            "cookTime": recipe_obj.get("cookTime", "30 mins"),
            "ingredients": recipe_obj.get("ingredients", []),
            "instructions": recipe_obj.get("instructions", []),
            "docUrl": recipe_obj.get("docUrl", ""),
            "docId": recipe_obj.get("docId", ""),
            "originalDiners": int(recipe_obj.get("originalDiners", db.get("preferences", {}).get("dinersCount", 4)) or 4),
            "dateAdded": datetime.now(timezone.utc).isoformat()
        }

    storage.save_db(db)
    return jsonify({
        "success": True,
        "isFavorite": is_favorite,
        "rating": 5 if is_favorite else 0,
        "recipeRatings": db["recipeRatings"],
        "recipeLibrary": db["recipeLibrary"]
    })


@api_bp.route("/recipes/rating", methods=["POST"])
def set_rating():
    """Sets numeric star rating (0-5) for a recipe (authenticated users only)."""
    creds = require_auth()
    payload = request.get_json() or {}
    recipe_name = str(payload.get("recipeName", "")).strip()
    if not recipe_name:
        raise AppError("Recipe name is required.")
    try:
        rating = max(0, min(5, int(payload.get("rating", 0))))
    except ValueError:
        rating = 0
    is_favorite = rating > 0

    storage = get_storage_provider(creds)
    db = storage.load_db()

    if "recipeRatings" not in db:
        db["recipeRatings"] = {}

    db["recipeRatings"][recipe_name] = {
        "isFavorite": is_favorite,
        "rating": rating,
        "ratedAt": datetime.now(timezone.utc).isoformat(),
        "favoritedAt": datetime.now(timezone.utc).isoformat() if is_favorite else None
    }

    storage.save_db(db)
    return jsonify({
        "success": True,
        "rating": rating,
        "isFavorite": is_favorite,
        "recipeRatings": db["recipeRatings"]
    })


@api_bp.route("/shopping/sync", methods=["POST"])
def sync_shopping_checklist():
    """Synchronizes in-store shopping checklist items and custom additions (authenticated users only)."""
    creds = require_auth()
    payload = request.get_json() or {}
    checked_items = payload.get("checkedItems", [])
    custom_items = payload.get("customItems", [])

    storage = get_storage_provider(creds)
    db = storage.load_db()

    if "mealPlan" not in db or not isinstance(db["mealPlan"], dict):
        db["mealPlan"] = {}

    if isinstance(checked_items, list):
        db["mealPlan"]["checkedItems"] = checked_items
    if isinstance(custom_items, list):
        db["mealPlan"]["customItems"] = custom_items

    storage.save_db(db)
    return jsonify({
        "success": True,
        "timestamp": db.get("lastUpdated"),
        "checkedCount": len(checked_items),
        "customCount": len(custom_items)
    })


@api_bp.route("/recipes", methods=["DELETE"])
def delete_recipes():
    """Deletes one or more recipes from history, purging DB records and trashing associated Google Docs."""
    creds = require_auth()
    payload = request.get_json() or {}
    recipe_names = payload.get("recipeNames", [])
    if isinstance(recipe_names, str):
        recipe_names = [recipe_names]
    if not isinstance(recipe_names, list) or not recipe_names:
        raise AppError("At least one recipe name must be provided for deletion.")

    storage = get_storage_provider(creds)
    db = storage.load_db()

    db, doc_ids = delete_recipes_from_db(db, recipe_names)

    trashed_count = 0
    if creds and doc_ids:
        for doc_id in doc_ids:
            if trash_drive_file(doc_id, creds):
                trashed_count += 1

    storage.save_db(db)
    return jsonify({
        "success": True,
        "deletedCount": len(recipe_names),
        "trashedDocCount": trashed_count,
        "db": db
    })


@api_bp.route("/recipes/import/interpret", methods=["POST"])
def interpret_imported_recipe():
    """Uses unified Multi-Provider AI to interpret and structure raw recipe text/notes (authenticated users only)."""
    require_auth()
    payload = request.get_json() or {}
    title = str(payload.get("title", "")).strip()
    raw_text = str(payload.get("rawText", "")).strip()
    if not raw_text:
        raise AppError("Recipe text or notes cannot be empty.")

    provider, model_tier, api_key, key_type, _ = _resolve_effective_ai_config()
    if not api_key:
        raise AppError("AI API key is not configured. Please supply an API key in Profile & Settings.")

    enforce_starter_ai_rate_limit(
        key_type=key_type,
        authenticated=True,
        uid=_get_current_uid(),
        client_ip=_get_client_ip(),
    )

    recipe = interpret_imported_recipe_ai(
        title=title,
        raw_text=raw_text,
        provider=provider,
        model_tier=model_tier,
        api_key=api_key,
        key_type=key_type,
    )

    return jsonify({
        "success": True,
        "recipe": recipe
    })


@api_bp.route("/recipes/import/save", methods=["POST"])
def save_imported_recipe():
    """Persists an interpreted recipe into the user's Recipe Library with today's date (authenticated users only)."""
    creds = require_auth()
    payload = request.get_json() or {}
    recipe = payload.get("recipe")
    if not recipe or not isinstance(recipe, dict) or not recipe.get("name"):
        raise AppError("Valid recipe data with a name is required.")

    is_favorite = bool(payload.get("isFavorite", False))
    recipe_name = str(recipe["name"]).strip()

    storage = get_storage_provider(creds)
    db = storage.load_db()

    prefs = db.get("preferences", {})
    diners_count = int(prefs.get("dinersCount", 4) or 4)
    today_date = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    if "recipeLibrary" not in db:
        db["recipeLibrary"] = {}
    if "recipeRatings" not in db:
        db["recipeRatings"] = {}

    formatted_recipe = {
        "name": recipe_name,
        "description": recipe.get("description", f"Delicious homemade {recipe_name}."),
        "prepTime": recipe.get("prepTime", "15 mins"),
        "cookTime": recipe.get("cookTime", "25 mins"),
        "ingredients": recipe.get("ingredients", []),
        "instructions": recipe.get("instructions", []),
        "docUrl": recipe.get("docUrl", ""),
        "docId": recipe.get("docId", ""),
        "originalDiners": diners_count,
        "lastScheduledDate": today_date,
        "dateAdded": datetime.now(timezone.utc).isoformat()
    }

    db["recipeLibrary"][recipe_name] = formatted_recipe

    if is_favorite:
        db["recipeRatings"][recipe_name] = {
            "isFavorite": True,
            "rating": 5,
            "favoritedAt": datetime.now(timezone.utc).isoformat()
        }

    # If this recipe was previously deleted, remove it from deletedRecipes tombstone list
    if "deletedRecipes" in db and isinstance(db["deletedRecipes"], list):
        if recipe_name in db["deletedRecipes"]:
            db["deletedRecipes"].remove(recipe_name)

    storage.save_db(db)
    return jsonify({
        "success": True,
        "recipe": formatted_recipe,
        "isFavorite": is_favorite,
        "db": db
    })
