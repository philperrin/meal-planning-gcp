"""
Pytest fixtures and test environment setup.
"""

import pytest

from app import create_app
from config import Config
from core.crypto import encrypt_json
from core.rate_limit import starter_ai_limiter

TEST_ENCRYPTION_KEY_HEX = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"


@pytest.fixture
def temp_db_path(tmp_path):
    """Provides a temporary path for isolated local JSON DB tests."""
    db_file = tmp_path / "test_db.json"
    return str(db_file)


@pytest.fixture
def app(temp_db_path, tmp_path, monkeypatch):
    """Configures a Flask test application with isolated local DB and local user store."""
    starter_ai_limiter.reset()
    monkeypatch.setattr(Config, "APP_ENV", "local")
    monkeypatch.setattr(Config, "STORAGE_MODE", "local")
    monkeypatch.setattr(Config, "DATA_STORE", "local")
    monkeypatch.setattr(Config, "LOCAL_DB_PATH", temp_db_path)
    monkeypatch.setattr(Config, "LOCAL_USERS_PATH", str(tmp_path / "test_users.json"))
    monkeypatch.setattr(Config, "GEMINI_API_KEY", "test-mock-key")
    monkeypatch.setattr(Config, "SECRET_KEY", "test-secret-key")
    monkeypatch.setattr(Config, "ENCRYPTION_KEY", TEST_ENCRYPTION_KEY_HEX)
    monkeypatch.setattr(Config, "GOOGLE_CLIENT_ID", "mock-client-id")
    monkeypatch.setattr(Config, "GOOGLE_CLIENT_SECRET", "mock-client-secret")
    monkeypatch.setattr(Config, "DEV_MOCK_AUTH", False)

    test_app = create_app()
    test_app.config["TESTING"] = True
    return test_app


@pytest.fixture
def client(app):
    """Provides a test client for simulating HTTP requests."""
    return app.test_client()


@pytest.fixture
def auth_client(app):
    """Provides an authenticated test client with AES-256-GCM encrypted session tokens (no client_secret)."""
    c = app.test_client()
    encrypted_tokens = encrypt_json(
        {
            "token": "mock-token",
            "refresh_token": "mock-refresh",
            "token_uri": "https://oauth2.googleapis.com/token",
            "scopes": ["https://www.googleapis.com/auth/calendar"],
        },
        key_hex=TEST_ENCRYPTION_KEY_HEX,
    )
    with c.session_transaction() as sess:
        sess["google_oauth_token"] = encrypted_tokens
        sess["google_user_profile"] = {
            "uid": "google-sub-test-123",
            "email": "testuser@gmail.com",
            "name": "Test User",
            "picture": "https://example.com/avatar.jpg"
        }
    return c


@pytest.fixture
def sample_recipes():
    """Provides realistic sample recipe data matching Gemini schema."""
    return [
        {
            "name": "Lemon Herb Grilled Chicken",
            "description": "Zesty, tender chicken breast seasoned with fresh rosemary and lemon.",
            "prepTime": "15 mins",
            "cookTime": "20 mins",
            "ingredients": [
                {"name": "chicken breast", "amount": 1.5, "unit": "lbs"},
                {"name": "olive oil", "amount": 2, "unit": "tbsp"},
                {"name": "lemon", "amount": 1, "unit": "whole"},
                {"name": "fresh rosemary", "amount": 1, "unit": "tbsp"},
                {"name": "kosher salt", "amount": 1, "unit": "tsp"},
                {"name": "black pepper", "amount": 0.5, "unit": "tsp"}
            ],
            "instructions": [
                "Marinate chicken in olive oil, lemon juice, and herbs.",
                "Grill on medium-high heat for 6-8 minutes per side.",
                "Rest for 5 minutes before slicing."
            ]
        },
        {
            "name": "Creamy Tomato Basil Penne",
            "description": "Rich comfort pasta tossed with crushed tomatoes, heavy cream, and fresh basil.",
            "prepTime": "10 mins",
            "cookTime": "15 mins",
            "ingredients": [
                {"name": "penne pasta", "amount": 1, "unit": "lbs"},
                {"name": "crushed tomato", "amount": 1, "unit": "can"},
                {"name": "heavy cream", "amount": 0.5, "unit": "cups"},
                {"name": "parmesan cheese", "amount": 0.5, "unit": "cups"},
                {"name": "garlic", "amount": 3, "unit": "cloves"},
                {"name": "fresh basil", "amount": 0.25, "unit": "cups"},
                {"name": "olive oil", "amount": 1, "unit": "tbsp"}
            ],
            "instructions": [
                "Boil penne in salted water until al dente.",
                "Saute garlic in olive oil, stir in tomatoes and cream.",
                "Toss pasta in sauce and garnish with parmesan and basil."
            ]
        }
    ]
