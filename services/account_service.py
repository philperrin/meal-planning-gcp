"""
Account Portability & Deletion Service (02-CORE-FEATURES-UX.md §3 Section D).

Provides:
  - `build_account_export`: Complete, human-readable JSON export of the user's
    profile, non-secret AI settings, preferences, meal plans, recipes, and ratings.
    Explicitly excludes raw or encrypted API keys and OAuth tokens.
  - `delete_user_account`: Permanently removes user data (Drive DB file to Trash,
    optional recipe Google Docs to Trash, Firestore `users/{uid}` deletion).
"""

import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from google.oauth2.credentials import Credentials

from config import Config
from services.drive_service import trash_drive_file
from services.storage_service import get_storage_provider
from services.user_store import default_ai_config, get_user_store

logger = logging.getLogger(__name__)


def build_account_export(
    uid: str,
    user_profile: Dict[str, Any],
    credentials: Optional[Credentials] = None,
) -> Dict[str, Any]:
    """Builds a sanitized JSON export archive for the signed-in user."""
    user_store = get_user_store()
    user_doc = user_store.get_user(uid) or {}
    ai_cfg = user_doc.get("aiConfig") if isinstance(user_doc.get("aiConfig"), dict) else default_ai_config()

    storage = get_storage_provider(credentials)
    db = storage.load_db()

    has_custom_key = bool(ai_cfg.get("encryptedApiKey"))

    return {
        "exportedAt": datetime.now(timezone.utc).isoformat(),
        "app": "meal-planner",
        "appVersion": Config.APP_VERSION,
        "schemaVersion": Config.SCHEMA_VERSION,
        "profile": {
            "uid": uid,
            "email": user_doc.get("email") or user_profile.get("email", ""),
            "displayName": user_doc.get("displayName") or user_profile.get("name", ""),
            "photoUrl": user_doc.get("photoUrl") or user_profile.get("picture"),
            "createdAt": user_doc.get("createdAt"),
            "updatedAt": user_doc.get("updatedAt"),
            "lastLoginAt": user_doc.get("lastLoginAt"),
            "loginCount": user_doc.get("loginCount", 1),
        },
        "aiSettings": {
            "provider": ai_cfg.get("provider", "gemini"),
            "modelTier": ai_cfg.get("modelTier", "fast"),
            "hasCustomApiKey": has_custom_key,
            "keyLast4": ai_cfg.get("keyLast4") if has_custom_key else None,
            "updatedAt": ai_cfg.get("updatedAt"),
        },
        "data": {
            "preferences": db.get("preferences", {}),
            "mealPlan": db.get("mealPlan"),
            "recipeLibrary": db.get("recipeLibrary", {}),
            "recipeRatings": db.get("recipeRatings", {}),
            "lastUpdated": db.get("lastUpdated"),
        },
    }


def delete_user_account(
    uid: str,
    credentials: Optional[Credentials] = None,
    *,
    delete_drive_docs: bool = False,
) -> Dict[str, Any]:
    """
    Permanently deletes user records across storage and metadata stores:
      1. Optionally moves generated recipe Google Docs to Drive Trash
      2. Moves Automated_Meal_Planner_DB.json to Drive Trash (or removes local DB)
      3. Deletes `users/{uid}` in Firestore (or local user store)
    """
    storage = get_storage_provider(credentials)
    trashed_doc_count = 0

    if delete_drive_docs and credentials:
        try:
            db = storage.load_db()
            doc_ids: List[str] = []
            for item in (db.get("recipeLibrary") or {}).values():
                if isinstance(item, dict):
                    doc_id = item.get("docId") or item.get("fileId")
                    if doc_id and doc_id not in doc_ids:
                        doc_ids.append(doc_id)
            for doc_id in doc_ids:
                if trash_drive_file(doc_id, credentials):
                    trashed_doc_count += 1
        except Exception as exc:
            logger.warning(f"Non-critical warning trashing recipe docs during account deletion: {exc}")

    drive_db_deleted = False
    try:
        drive_db_deleted = storage.delete_db()
    except Exception as exc:
        logger.warning(f"Warning deleting storage DB during account deletion for {uid}: {exc}")

    user_record_deleted = get_user_store().delete_user(uid)

    logger.info(
        f"Deleted account for uid={uid} (userRecordDeleted={user_record_deleted}, "
        f"driveDbDeleted={drive_db_deleted}, trashedDocCount={trashed_doc_count})"
    )

    return {
        "deleted": True,
        "userRecordDeleted": user_record_deleted,
        "driveDbDeleted": drive_db_deleted,
        "trashedDocCount": trashed_doc_count,
    }
