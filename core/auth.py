"""
Google OAuth 2.0 Authentication & Token Lifecycle Manager.
Provides authorization URL generation, code-for-token exchange,
AES-256-GCM encrypted session token storage (never storing client_secret in cookies),
automatic token refresh, and local-only DEV_MOCK_AUTH support.
"""

import os
import logging
from typing import Optional, Dict, Any
from flask import session, url_for
from google.oauth2.credentials import Credentials
from google.auth.transport.requests import Request
from google_auth_oauthlib.flow import Flow
import googleapiclient.discovery

from config import Config
from core.crypto import encrypt_json, decrypt_json, is_encrypted_token, CryptoError
from core.exceptions import AuthRequiredError

# Relax Google scope equivalence formatting (safe in all environments)
os.environ.setdefault("OAUTHLIB_RELAX_TOKEN_SCOPE", "1")

logger = logging.getLogger(__name__)

SESSION_TOKEN_KEY = "google_oauth_token"
SESSION_USER_KEY = "google_user_profile"
SESSION_DEV_MOCK_KEY = "dev_mock_auth"
SESSION_PERSONAL_KEY = "personal_gemini_api_key"
SESSION_PERSONAL_KEY_LAST4 = "personal_gemini_api_key_last4"


def is_dev_mock_auth_enabled() -> bool:
    """Returns True ONLY when DEV_MOCK_AUTH=true and APP_ENV == 'local'."""
    return bool(Config.DEV_MOCK_AUTH and Config.APP_ENV == "local")


def store_session_tokens(token_data: Dict[str, Any]) -> None:
    """
    Encrypts OAuth token fields with AES-256-GCM before storing in the Flask session cookie.
    Explicitly strips client_id and client_secret so secrets are never serialized to cookies.
    """
    sanitized = {
        "token": token_data.get("token"),
        "refresh_token": token_data.get("refresh_token"),
        "token_uri": token_data.get("token_uri", "https://oauth2.googleapis.com/token"),
        "scopes": list(token_data.get("scopes") or Config.GOOGLE_OAUTH_SCOPES),
    }
    session[SESSION_TOKEN_KEY] = encrypt_json(sanitized)
    session.modified = True


def _load_session_token_data() -> Optional[Dict[str, Any]]:
    """Decrypts and returns OAuth token data from session, or None if missing/invalid."""
    raw = session.get(SESSION_TOKEN_KEY)
    if not raw:
        return None

    if is_encrypted_token(raw):
        try:
            data = decrypt_json(raw)
        except CryptoError as exc:
            logger.warning(f"Invalid or undecryptable session token payload; clearing session: {exc}")
            session.pop(SESSION_TOKEN_KEY, None)
            return None
    elif isinstance(raw, dict):
        # Graceful read for legacy unencrypted session cookies during rollout;
        # strip any legacy client_secret immediately.
        data = {
            "token": raw.get("token"),
            "refresh_token": raw.get("refresh_token"),
            "token_uri": raw.get("token_uri", "https://oauth2.googleapis.com/token"),
            "scopes": raw.get("scopes", Config.GOOGLE_OAUTH_SCOPES),
        }
    else:
        session.pop(SESSION_TOKEN_KEY, None)
        return None

    if not data.get("token"):
        return None
    return data


def create_oauth_flow(redirect_uri: Optional[str] = None, state: Optional[str] = None) -> Flow:
    """Creates a Google OAuth Flow instance configured with app credentials and scopes."""
    client_config = {
        "web": {
            "client_id": Config.GOOGLE_CLIENT_ID,
            "client_secret": Config.GOOGLE_CLIENT_SECRET,
            "auth_uri": "https://accounts.google.com/o/oauth2/auth",
            "token_uri": "https://oauth2.googleapis.com/token",
        }
    }

    flow = Flow.from_client_config(
        client_config=client_config,
        scopes=Config.GOOGLE_OAUTH_SCOPES,
        state=state
    )

    if not redirect_uri:
        if Config.GOOGLE_REDIRECT_URI:
            redirect_uri = Config.GOOGLE_REDIRECT_URI
        else:
            redirect_uri = url_for("views.auth_callback", _external=True)

    flow.redirect_uri = redirect_uri
    return flow


def get_authorization_url(redirect_uri: Optional[str] = None) -> tuple[str, str, Optional[str]]:
    """Generates the authorization URL, state token, and PKCE code_verifier for initiating Google Sign-In."""
    flow = create_oauth_flow(redirect_uri)
    auth_url, state = flow.authorization_url(
        access_type="offline",
        include_granted_scopes="true",
        prompt="consent"
    )
    code_verifier = getattr(flow, "code_verifier", None)
    return auth_url, state, code_verifier


def exchange_code_for_tokens(
    code: str,
    state: Optional[str] = None,
    redirect_uri: Optional[str] = None,
    code_verifier: Optional[str] = None
) -> Dict[str, Any]:
    """Exchanges an authorization code for access and refresh tokens, saving encrypted tokens to session."""
    flow = create_oauth_flow(redirect_uri, state=state)

    if not code_verifier:
        code_verifier = session.get("code_verifier")
    if code_verifier:
        flow.code_verifier = code_verifier

    flow.fetch_token(code=code)
    creds = flow.credentials

    token_data = {
        "token": creds.token,
        "refresh_token": creds.refresh_token,
        "token_uri": creds.token_uri or "https://oauth2.googleapis.com/token",
        "scopes": list(creds.scopes or Config.GOOGLE_OAUTH_SCOPES),
    }

    session.pop(SESSION_DEV_MOCK_KEY, None)
    store_session_tokens(token_data)

    # Fetch and cache basic user profile (including immutable Google 'id'/'sub')
    try:
        user_info_service = googleapiclient.discovery.build(
            "oauth2", "v2", credentials=creds, cache_discovery=False
        )
        user_info = user_info_service.userinfo().get().execute()
        email = user_info.get("email")
        uid = user_info.get("id") or user_info.get("sub") or email
        user_profile = {
            "uid": uid,
            "email": email,
            "name": user_info.get("name"),
            "picture": user_info.get("picture"),
        }
        session[SESSION_USER_KEY] = user_profile

        # Track user login in Firestore metadata store (or local JSON fallback) and alert on new user
        try:
            from services.user_store import get_user_store
            user_doc, _ = get_user_store().record_login(
                uid=str(uid),
                email=email or "",
                display_name=user_info.get("name") or email or "Google User",
                photo_url=user_info.get("picture"),
            )
            if user_doc.get("displayName"):
                user_profile["name"] = user_doc["displayName"]
                session[SESSION_USER_KEY] = user_profile
        except Exception as reg_err:
            logger.warning(f"User store login recording non-critical warning: {reg_err}")
    except Exception as e:
        logger.warning(f"Could not retrieve user info after token exchange: {e}")
        session[SESSION_USER_KEY] = {"uid": None, "email": "user@google.com", "name": "Google User"}

    return token_data


def login_dev_mock_user() -> Dict[str, Any]:
    """
    Establishes a local mock authenticated session for offline localhost development.
    Strictly forbidden outside APP_ENV == 'local' with DEV_MOCK_AUTH=true.
    """
    if not is_dev_mock_auth_enabled():
        raise AuthRequiredError("Local dev mock authentication is not enabled.")

    mock_profile = {
        "uid": "dev-local-user",
        "email": "dev@localhost",
        "name": "Local Dev User",
        "picture": "",
    }
    session.pop(SESSION_TOKEN_KEY, None)
    session[SESSION_DEV_MOCK_KEY] = True
    session[SESSION_USER_KEY] = mock_profile
    session.modified = True
    try:
        from services.user_store import get_user_store
        user_doc, _ = get_user_store().record_login(
            uid=mock_profile["uid"],
            email=mock_profile["email"],
            display_name=mock_profile["name"],
            photo_url=mock_profile["picture"],
        )
        if user_doc.get("displayName"):
            mock_profile["name"] = user_doc["displayName"]
            session[SESSION_USER_KEY] = mock_profile
    except Exception as reg_err:
        logger.warning(f"Local dev mock user store warning: {reg_err}")
    return mock_profile


def get_user_credentials() -> Optional[Credentials]:
    """
    Retrieves OAuth credentials from the encrypted session, automatically refreshing if expired.
    Injects client_id and client_secret server-side from Config.
    Returns None if no Google OAuth token is stored in session.
    """
    token_data = _load_session_token_data()
    if not token_data:
        return None

    creds = Credentials(
        token=token_data.get("token"),
        refresh_token=token_data.get("refresh_token"),
        token_uri=token_data.get("token_uri", "https://oauth2.googleapis.com/token"),
        client_id=Config.GOOGLE_CLIENT_ID,
        client_secret=Config.GOOGLE_CLIENT_SECRET,
        scopes=token_data.get("scopes", Config.GOOGLE_OAUTH_SCOPES),
    )

    if creds.expired and creds.refresh_token:
        try:
            creds.refresh(Request())
            token_data["token"] = creds.token
            store_session_tokens(token_data)
            logger.info("Successfully refreshed expired Google OAuth access token.")
        except Exception as e:
            logger.error(f"Failed to refresh expired OAuth token: {e}")
            session.pop(SESSION_TOKEN_KEY, None)
            return None

    return creds


def is_authenticated() -> bool:
    """Checks whether the current session is authenticated via Google OAuth or local DEV_MOCK_AUTH."""
    if session.get(SESSION_DEV_MOCK_KEY) and is_dev_mock_auth_enabled():
        return True
    creds = get_user_credentials()
    return bool(creds and creds.valid)


def require_auth() -> Optional[Credentials]:
    """
    Verifies the current session is authenticated (raising 401 AuthRequiredError otherwise).
    Returns Google OAuth Credentials for Google-authenticated users, or None for local DEV_MOCK_AUTH.
    """
    if not is_authenticated():
        raise AuthRequiredError("Please sign in with Google to access this service.")
    return get_user_credentials()


def require_credentials() -> Credentials:
    """Returns valid Google OAuth credentials (required for Calendar/Docs APIs) or raises 401."""
    creds = get_user_credentials()
    if not creds or not creds.valid:
        raise AuthRequiredError("Please sign in with Google to access this service.")
    return creds


def get_current_user() -> Optional[Dict[str, Any]]:
    """Returns cached user profile info if signed in."""
    if not is_authenticated():
        return None
    return session.get(SESSION_USER_KEY, {})


def clear_session_auth() -> None:
    """Logs out the user by removing auth tokens, profile, and session API keys."""
    session.pop(SESSION_TOKEN_KEY, None)
    session.pop(SESSION_USER_KEY, None)
    session.pop(SESSION_DEV_MOCK_KEY, None)
    session.pop(SESSION_PERSONAL_KEY, None)
    session.pop(SESSION_PERSONAL_KEY_LAST4, None)
    session.modified = True
