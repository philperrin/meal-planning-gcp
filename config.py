"""
Configuration settings for the Meal Planning Assistant.
Loads settings from environment variables and provides sensible defaults
aligned with MHDV Standard GCP Stack (03-STANDARD-GCP-STACK.md).
"""

import os
from pathlib import Path
from dotenv import load_dotenv

# Load .env file if present
load_dotenv()

BASE_DIR = Path(__file__).resolve().parent


def _resolve_app_env() -> str:
    explicit = os.getenv("APP_ENV", "").strip().lower()
    if explicit in ("local", "dev", "production"):
        return explicit
    flask_env = os.getenv("FLASK_ENV", "production").strip().lower()
    if flask_env in ("development", "local"):
        return "local"
    return "production"


APP_ENV = _resolve_app_env()

# Allow OAuth2 over HTTP ONLY in local development; relax Google scope formatting safely
if APP_ENV == "local":
    os.environ.setdefault("OAUTHLIB_INSECURE_TRANSPORT", "1")
else:
    os.environ.pop("OAUTHLIB_INSECURE_TRANSPORT", None)
os.environ.setdefault("OAUTHLIB_RELAX_TOKEN_SCOPE", "1")

# Application and Database Schema Versioning
APP_VERSION = os.getenv("APP_VERSION", "2026.0.004")
SCHEMA_VERSION = int(os.getenv("SCHEMA_VERSION", "1"))


class Config:
    APP_VERSION = APP_VERSION
    SCHEMA_VERSION = SCHEMA_VERSION
    APP_ENV = APP_ENV
    GCP_PROJECT_ID = os.getenv("GCP_PROJECT_ID") or os.getenv("PROJECT_ID", "meal-planning-app-507921")
    PROJECT_ID = GCP_PROJECT_ID  # Backward-compatible alias
    APP_ORIGIN = os.getenv("APP_ORIGIN", "https://mealplanner.milehighdataviz.com").strip()
    PORT = int(os.getenv("PORT", 8080))
    FLASK_ENV = os.getenv("FLASK_ENV", "development" if APP_ENV == "local" else "production")
    DEBUG = APP_ENV == "local" or FLASK_ENV == "development"

    # Secrets (Secret Manager in dev/production; .env in local)
    SECRET_KEY = (
        os.getenv("SESSION_SECRET", "").strip()
        or os.getenv("SECRET_KEY", "").strip()
        or "dev-secret-key-change-in-prod-meal-planner"
    )
    ENCRYPTION_KEY = os.getenv("ENCRYPTION_KEY", "").strip()

    # Session Cookie Configuration
    SESSION_COOKIE_NAME = "meal_planner_session"
    SESSION_COOKIE_HTTPONLY = True
    SESSION_COOKIE_SAMESITE = "Lax"
    SESSION_COOKIE_SECURE = APP_ENV != "local"

    # Local-only mock auth (strictly ignored whenever APP_ENV != 'local')
    DEV_MOCK_AUTH = os.getenv("DEV_MOCK_AUTH", "").strip().lower() == "true"

    # Legal & Cross-Site Links
    PRIVACY_POLICY_URL = os.getenv("PRIVACY_POLICY_URL", "https://www.milehighdataviz.com/privacy").strip()
    TERMS_URL = os.getenv("TERMS_URL", "https://www.milehighdataviz.com/terms").strip()

    # Multi-Provider BYOK AI Configuration (Gemini Starter + Gemini/OpenAI/Anthropic BYOK)
    GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
    GEMINI_PRIMARY_MODEL = os.getenv("GEMINI_PRIMARY_MODEL", "gemini-2.5-flash")
    GEMINI_FALLBACK_MODELS = ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-1.5-flash"]
    GEMINI_QUALITY_MODELS = ["gemini-2.5-pro", "gemini-2.5-flash"]
    OPENAI_FAST_MODEL = os.getenv("OPENAI_FAST_MODEL", "gpt-4.1-mini")
    OPENAI_QUALITY_MODEL = os.getenv("OPENAI_QUALITY_MODEL", "gpt-4.1")
    ANTHROPIC_FAST_MODEL = os.getenv("ANTHROPIC_FAST_MODEL", "claude-haiku-4-5")
    ANTHROPIC_QUALITY_MODEL = os.getenv("ANTHROPIC_QUALITY_MODEL", "claude-sonnet-4-5")
    GEMINI_MAX_RETRIES = 3
    GEMINI_INITIAL_RETRY_DELAY = 1.5

    # Starter-Key Rate Limiting (per-IP for guests, per-user for signed-in starter users)
    RATE_LIMIT_WINDOW_SECONDS = int(os.getenv("RATE_LIMIT_WINDOW_SECONDS", "3600"))
    GUEST_AI_RATE_LIMIT = int(os.getenv("GUEST_AI_RATE_LIMIT", "5"))
    STARTER_AI_RATE_LIMIT = int(os.getenv("STARTER_AI_RATE_LIMIT", "15"))

    # Google OAuth 2.0 Web Client
    GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID", "").strip()
    GOOGLE_CLIENT_SECRET = os.getenv("GOOGLE_CLIENT_SECRET", "").strip()
    GOOGLE_REDIRECT_URI = os.getenv("GOOGLE_REDIRECT_URI", "").strip()

    # Google Analytics 4
    GA_MEASUREMENT_ID = os.getenv("GA_MEASUREMENT_ID", "").strip()

    # Minimal Verified Tier 2 OAuth Scopes (Calendar, app-created Drive files/Docs, User Profile)
    GOOGLE_OAUTH_SCOPES = [
        "openid",
        "https://www.googleapis.com/auth/userinfo.email",
        "https://www.googleapis.com/auth/userinfo.profile",
        "https://www.googleapis.com/auth/calendar",
        "https://www.googleapis.com/auth/drive.file",
    ]

    # Workspace & Database Configuration
    DB_FILENAME = "Automated_Meal_Planner_DB.json"
    PARENT_FOLDER_NAME = "Meal Plan Recipes"
    STORAGE_MODE = os.getenv("STORAGE_MODE", "drive")  # 'drive' or 'local'
    LOCAL_DB_PATH = os.getenv("LOCAL_DB_PATH", str(BASE_DIR / "data" / "Automated_Meal_Planner_DB.json"))

    # Firestore Metadata Configuration (Phase 2+ users/{uid} store)
    DATA_STORE = os.getenv("DATA_STORE", "local" if APP_ENV == "local" else "firestore").strip().lower()
    FIRESTORE_USERS_COLLECTION = os.getenv(
        "FIRESTORE_USERS_COLLECTION",
        "dev_users" if APP_ENV == "dev" else "users",
    ).strip()
    LOCAL_USERS_PATH = os.getenv("LOCAL_USERS_PATH", str(BASE_DIR / "data" / "local-users.json"))

    # Legacy GCS User Registry Configuration (retired in Phase 2 once Firestore user_store is active)
    USER_REGISTRY_BUCKET = os.getenv("USER_REGISTRY_BUCKET", f"{GCP_PROJECT_ID}-user-registry")
    USER_REGISTRY_FILE = os.getenv("USER_REGISTRY_FILE", "users_registry.json")
    LOCAL_USER_REGISTRY_PATH = os.getenv("LOCAL_USER_REGISTRY_PATH", str(BASE_DIR / "data" / "users_registry.json"))
