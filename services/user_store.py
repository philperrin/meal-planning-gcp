"""
Firestore User Metadata Store (Phase 2 Thin Firestore Layer + Local JSON Fallback).

Manages the canonical MHDV `users/{uid}` document contract defined in SPEC-TEMPLATE.md
and docs/SPEC.md §4.2 so Phase 5 (Node/Express) reads the exact same documents
with zero profile or BYOK key migration.

Responsibilities:
  - Upsert user profile & login tracking on sign-in
  - Emit structured Cloud Logging `[NEW_USER_ALERT]` on first sign-in
  - Persist editable profile fields (`displayName`)
  - Persist AES-256-GCM encrypted Multi-Provider BYOK `aiConfig`
  - Delete `users/{uid}` cleanly on `DELETE /api/account`
"""

import json
import logging
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

from config import Config

logger = logging.getLogger(__name__)

VALID_PROVIDERS = ("gemini", "openai", "anthropic")
VALID_MODEL_TIERS = ("fast", "quality")


def default_ai_config() -> Dict[str, Any]:
    """Canonical default StoredAiConfig shape (matches SPEC-TEMPLATE.md)."""
    return {
        "provider": "gemini",
        "modelTier": "fast",
        "encryptedApiKey": None,
        "keyLast4": None,
        "updatedAt": None,
    }


def build_new_user_doc(
    uid: str,
    email: str,
    display_name: str,
    photo_url: Optional[str] = None,
    now_iso: Optional[str] = None,
) -> Dict[str, Any]:
    """Constructs a fresh canonical MHDV UserDoc."""
    ts = now_iso or datetime.now(timezone.utc).isoformat()
    return {
        "uid": uid,
        "email": email,
        "displayName": display_name or email or "Meal Planner User",
        "photoUrl": photo_url or None,
        "aiConfig": default_ai_config(),
        "createdAt": ts,
        "updatedAt": ts,
        "lastLoginAt": ts,
        "loginCount": 1,
        "driveMigratedAt": None,
        "driveBackupFileId": None,
    }


def _emit_new_user_alert(uid: str, email: str, display_name: str, timestamp: str) -> None:
    """Emits a structured Cloud Logging [NEW_USER_ALERT] event (never raises)."""
    try:
        payload = {
            "severity": "NOTICE",
            "event": "NEW_USER_SIGNUP",
            "alert_tag": "[NEW_USER_ALERT]",
            "app_name": "meal-planner",
            "uid": uid,
            "user_email": email,
            "user_name": display_name,
            "timestamp": timestamp,
            "message": f"[NEW_USER_ALERT] New meal-planner user signup: {display_name} <{email}>",
        }
        logger.info(payload["message"], extra={"json_fields": payload})
        print(json.dumps(payload), flush=True)
    except Exception as exc:
        logger.warning(f"Non-critical failure emitting [NEW_USER_ALERT]: {exc}")


class BaseUserStore:
    """Abstract interface shared by LocalUserStore and FirestoreUserStore."""

    def get_user(self, uid: str) -> Optional[Dict[str, Any]]:
        raise NotImplementedError

    def _put_user(self, uid: str, doc: Dict[str, Any]) -> None:
        raise NotImplementedError

    def delete_user(self, uid: str) -> bool:
        raise NotImplementedError

    def record_login(
        self,
        uid: str,
        email: str,
        display_name: str,
        photo_url: Optional[str] = None,
    ) -> Tuple[Dict[str, Any], bool]:
        """
        Records a user login. Creates `users/{uid}` and emits `[NEW_USER_ALERT]`
        on first sign-in; updates `lastLoginAt` and `loginCount` on returning sign-ins.
        Returns (user_doc, is_new_user).
        """
        if not uid:
            raise ValueError("uid is required to record user login.")

        now_iso = datetime.now(timezone.utc).isoformat()
        existing = self.get_user(uid)

        if not existing:
            doc = build_new_user_doc(
                uid=uid,
                email=email,
                display_name=display_name,
                photo_url=photo_url,
                now_iso=now_iso,
            )
            self._put_user(uid, doc)
            _emit_new_user_alert(uid, email, doc["displayName"], now_iso)
            return doc, True

        # Returning user — preserve user-edited displayName and aiConfig
        doc = dict(existing)
        doc["uid"] = uid
        if email:
            doc["email"] = email
        if not doc.get("displayName") and display_name:
            doc["displayName"] = display_name
        if photo_url:
            doc["photoUrl"] = photo_url
        if not isinstance(doc.get("aiConfig"), dict):
            doc["aiConfig"] = default_ai_config()
        doc["lastLoginAt"] = now_iso
        doc["updatedAt"] = now_iso
        doc["loginCount"] = int(doc.get("loginCount", 0) or 0) + 1
        self._put_user(uid, doc)
        logger.info(f"USER_LOGIN: Returning user {doc.get('displayName')} ({doc.get('email')}) - Login #{doc['loginCount']}")
        return doc, False

    def ensure_user(
        self,
        uid: str,
        email: str = "",
        display_name: str = "",
        photo_url: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Returns existing `users/{uid}` or initializes one without incrementing loginCount."""
        existing = self.get_user(uid)
        if existing:
            if not isinstance(existing.get("aiConfig"), dict):
                existing["aiConfig"] = default_ai_config()
            return existing
        doc = build_new_user_doc(uid=uid, email=email, display_name=display_name, photo_url=photo_url)
        self._put_user(uid, doc)
        return doc

    def update_profile(
        self,
        uid: str,
        display_name: Optional[str] = None,
        email: str = "",
        photo_url: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Updates editable profile fields on `users/{uid}`."""
        doc = self.ensure_user(uid, email=email, display_name=display_name or "", photo_url=photo_url)
        if display_name is not None:
            cleaned = display_name.strip()
            if cleaned:
                doc["displayName"] = cleaned
        doc["updatedAt"] = datetime.now(timezone.utc).isoformat()
        self._put_user(uid, doc)
        return doc

    def update_ai_config(
        self,
        uid: str,
        provider: str,
        model_tier: str,
        encrypted_api_key: Optional[str],
        key_last4: Optional[str],
        *,
        keep_existing_key: bool = False,
        email: str = "",
        display_name: str = "",
    ) -> Dict[str, Any]:
        """Updates `users/{uid}.aiConfig` with validated provider, tier, and encrypted key."""
        if provider not in VALID_PROVIDERS:
            raise ValueError(f"Unsupported AI provider '{provider}'. Must be one of {VALID_PROVIDERS}.")
        if model_tier not in VALID_MODEL_TIERS:
            raise ValueError(f"Unsupported model tier '{model_tier}'. Must be one of {VALID_MODEL_TIERS}.")

        doc = self.ensure_user(uid, email=email, display_name=display_name)
        current_ai = doc.get("aiConfig") if isinstance(doc.get("aiConfig"), dict) else default_ai_config()
        now_iso = datetime.now(timezone.utc).isoformat()

        if keep_existing_key:
            final_encrypted = current_ai.get("encryptedApiKey")
            final_last4 = current_ai.get("keyLast4")
        else:
            final_encrypted = encrypted_api_key
            final_last4 = key_last4

        doc["aiConfig"] = {
            "provider": provider,
            "modelTier": model_tier,
            "encryptedApiKey": final_encrypted,
            "keyLast4": final_last4,
            "updatedAt": now_iso,
        }
        doc["updatedAt"] = now_iso
        self._put_user(uid, doc)
        return doc

    def clear_ai_key(self, uid: str, email: str = "", display_name: str = "") -> Dict[str, Any]:
        """Removes the user's custom BYOK key and reverts provider to Gemini starter mode."""
        doc = self.ensure_user(uid, email=email, display_name=display_name)
        current_ai = doc.get("aiConfig") if isinstance(doc.get("aiConfig"), dict) else default_ai_config()
        now_iso = datetime.now(timezone.utc).isoformat()

        doc["aiConfig"] = {
            "provider": "gemini",
            "modelTier": current_ai.get("modelTier", "fast") if current_ai.get("modelTier") in VALID_MODEL_TIERS else "fast",
            "encryptedApiKey": None,
            "keyLast4": None,
            "updatedAt": now_iso,
        }
        doc["updatedAt"] = now_iso
        self._put_user(uid, doc)
        return doc


class LocalUserStore(BaseUserStore):
    """Thread-safe local JSON user metadata store (`data/local-users.json`) for localhost & tests."""

    _lock = threading.Lock()

    def __init__(self, file_path: Optional[str] = None):
        self.file_path = Path(file_path or Config.LOCAL_USERS_PATH)

    def _read_all(self) -> Dict[str, Dict[str, Any]]:
        if not self.file_path.exists():
            return {}
        try:
            with open(self.file_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            return data if isinstance(data, dict) else {}
        except Exception as exc:
            logger.warning(f"Failed reading local user store at {self.file_path}: {exc}")
            return {}

    def _write_all(self, data: Dict[str, Dict[str, Any]]) -> None:
        self.file_path.parent.mkdir(parents=True, exist_ok=True)
        with open(self.file_path, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)

    def get_user(self, uid: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            all_users = self._read_all()
            doc = all_users.get(uid)
            return dict(doc) if isinstance(doc, dict) else None

    def _put_user(self, uid: str, doc: Dict[str, Any]) -> None:
        with self._lock:
            all_users = self._read_all()
            all_users[uid] = doc
            self._write_all(all_users)

    def delete_user(self, uid: str) -> bool:
        with self._lock:
            all_users = self._read_all()
            if uid in all_users:
                del all_users[uid]
                self._write_all(all_users)
                return True
            return False


class FirestoreUserStore(BaseUserStore):
    """Google Cloud Firestore (Native Mode) store for `users/{uid}` (or `dev_users/{uid}`)."""

    def __init__(
        self,
        project_id: Optional[str] = None,
        collection_name: Optional[str] = None,
        client: Any = None,
    ):
        self.project_id = project_id or Config.GCP_PROJECT_ID
        self.collection_name = collection_name or Config.FIRESTORE_USERS_COLLECTION
        self._client = client

    def _get_client(self):
        if self._client is None:
            from google.cloud import firestore
            self._client = firestore.Client(project=self.project_id)
        return self._client

    def _doc_ref(self, uid: str):
        return self._get_client().collection(self.collection_name).document(uid)

    def get_user(self, uid: str) -> Optional[Dict[str, Any]]:
        snap = self._doc_ref(uid).get()
        if not snap.exists:
            return None
        data = snap.to_dict()
        return dict(data) if isinstance(data, dict) else None

    def _put_user(self, uid: str, doc: Dict[str, Any]) -> None:
        self._doc_ref(uid).set(doc, merge=True)

    def delete_user(self, uid: str) -> bool:
        ref = self._doc_ref(uid)
        snap = ref.get()
        if not snap.exists:
            return False
        ref.delete()
        return True


_firestore_client_cache = None


def get_user_store() -> BaseUserStore:
    """
    Factory returning FirestoreUserStore when DATA_STORE == 'firestore',
    otherwise LocalUserStore (`data/local-users.json`).
    """
    if Config.DATA_STORE == "firestore":
        return FirestoreUserStore(
            project_id=Config.GCP_PROJECT_ID,
            collection_name=Config.FIRESTORE_USERS_COLLECTION,
        )
    return LocalUserStore(Config.LOCAL_USERS_PATH)
