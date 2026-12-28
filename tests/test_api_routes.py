"""
Integration tests for Flask REST API routes (/api/*).
"""

import json
from unittest.mock import patch
from config import Config

def test_index_route_unauthenticated(client):
    """When logged out, authenticated sidebar tabs (History, Preferences, Profile) and Welcome step cards must not appear."""
    response = client.get("/")
    assert response.status_code == 200
    html = response.get_data(as_text=True)
    assert "Meal Planner" in html
    assert "mhdv-tokens.css" in html
    assert "styles.css" in html
    assert "api_client.js" in html
    assert "app.js" in html

    # Authenticated-only sidebar tabs should NOT appear when logged out
    assert 'data-view="history"' not in html
    assert 'data-view="preferences"' not in html
    assert 'data-view="profile"' not in html
    # Public Guest-accessible views ARE available
    assert 'data-view="planner"' in html

    # Authenticated step cards should NOT appear
    assert "Generate Meal Plans" not in html

    # Standard MHDV public sign-in card & guest notice should be present
    assert "Continue with Google" in html
    assert "Send Recipes to Your Calendar" in html
    assert "View Your Recipe History" in html
    assert "won't save plans or add events to your Google Calendar" in html

    # Verify version identifiers rendered in index HTML
    assert Config.APP_VERSION in html
    assert f"Schema v{Config.SCHEMA_VERSION}" in html
    assert f'appVersion: "{Config.APP_VERSION}"' in html
    assert f'schemaVersion: {Config.SCHEMA_VERSION}' in html
    assert "mailto:phil@milehighdataviz.com?subject=" in html


def test_index_route_authenticated(auth_client):
    """When logged in, all sidebar navigation items and welcome step cards must be present."""
    response = auth_client.get("/")
    assert response.status_code == 200
    html = response.get_data(as_text=True)
    assert 'data-view="planner"' in html
    assert 'data-view="history"' in html
    assert 'data-view="preferences"' in html
    assert 'data-view="profile"' in html
    assert "handleSignOut()" in html
    assert "Generate Meal Plans" in html
    assert Config.APP_VERSION in html

def test_google_analytics_rendering(client, monkeypatch):
    """Verify that GA4 snippet renders conditionally based on GA_MEASUREMENT_ID."""
    from config import Config

    # Case 1: GA_MEASUREMENT_ID is set
    monkeypatch.setattr(Config, "GA_MEASUREMENT_ID", "G-TEST999XYZ")
    resp = client.get("/")
    assert resp.status_code == 200
    html = resp.get_data(as_text=True)
    assert "https://www.googletagmanager.com/gtag/js?id=G-TEST999XYZ" in html
    assert "gtag('config', 'G-TEST999XYZ'" in html

    # Case 2: GA_MEASUREMENT_ID is empty
    monkeypatch.setattr(Config, "GA_MEASUREMENT_ID", "")
    resp = client.get("/")
    assert resp.status_code == 200
    html_empty = resp.get_data(as_text=True)
    assert "googletagmanager.com" not in html_empty
    assert "G-TEST999XYZ" not in html_empty

def test_auth_status_route(client):
    response = client.get("/auth/status")
    assert response.status_code == 200
    data = response.get_json()
    assert "authenticated" in data
    assert data["authenticated"] is False

def test_api_load_data_unauthenticated(client):
    response = client.get("/api/data")
    assert response.status_code == 200
    data = response.get_json()
    assert data["success"] is True
    assert "db" in data
    assert "preferences" in data["db"]
    assert data["db"]["schemaVersion"] == Config.SCHEMA_VERSION
    assert data["db"]["appVersion"] == Config.APP_VERSION
    assert data["schemaVersion"] == Config.SCHEMA_VERSION
    assert data["appVersion"] == Config.APP_VERSION
    assert "dbVersionInfo" in data
    assert data["dbVersionInfo"]["schemaVersion"] == Config.SCHEMA_VERSION
    assert data["dbVersionInfo"]["appVersion"] == Config.APP_VERSION
    assert data["dbVersionInfo"]["isMatch"] is True
    assert data["authenticated"] is False
    assert data["hasApiKey"] is True
    assert data["apiKeyStatus"]["activeKeyType"] == "shared"

def test_api_load_data_authenticated(auth_client):
    response = auth_client.get("/api/data")
    assert response.status_code == 200
    data = response.get_json()
    assert data["success"] is True
    assert data["authenticated"] is True
    assert data["schemaVersion"] == Config.SCHEMA_VERSION
    assert data["appVersion"] == Config.APP_VERSION
    assert data["db"]["schemaVersion"] == Config.SCHEMA_VERSION
    assert data["db"]["appVersion"] == Config.APP_VERSION
    assert "dbVersionInfo" in data
    assert data["dbVersionInfo"]["schemaVersion"] == Config.SCHEMA_VERSION
    assert data["dbVersionInfo"]["appVersion"] == Config.APP_VERSION
    assert data["dbVersionInfo"]["isMatch"] is True

def test_unauthenticated_meal_plan_generation(client, sample_recipes):
    """
    When logged out, generated meals must be returned in the response for observation
    but MUST NOT be saved to any database, recipeLibrary, or history.
    """
    with patch("routes.api.generate_meal_plan_ai", return_value=sample_recipes):
        payload = {
            "mealCount": 2,
            "planPreferences": "Quick dinners",
            "reusedRecipeNames": [],
            "selectedTags": ["quick"],
            "lockedIndices": [],
            "pantryIngredients": []
        }
        response = client.post("/api/meal-plan/generate", json=payload)
        assert response.status_code == 200
        data = response.get_json()
        assert data["success"] is True
        assert len(data["db"]["mealPlan"]["recipes"]) == 2
        # Recipe library should not contain unauthenticated recipes
        assert data["db"].get("recipeLibrary") == {}

        # Verify history requires authentication (401)
        hist_resp = client.get("/api/recipes/history")
        assert hist_resp.status_code == 401

def test_authenticated_meal_plan_generation(auth_client, sample_recipes):
    """
    When logged in, generated meals must be saved to recipeLibrary and persisted in database.
    """
    with patch("routes.api.generate_meal_plan_ai", return_value=sample_recipes):
        payload = {
            "mealCount": 2,
            "planPreferences": "Quick dinners",
            "reusedRecipeNames": [],
            "selectedTags": ["quick"],
            "lockedIndices": [],
            "pantryIngredients": []
        }
        response = auth_client.post("/api/meal-plan/generate", json=payload)
        assert response.status_code == 200
        data = response.get_json()
        assert data["success"] is True
        assert len(data["db"]["mealPlan"]["recipes"]) == 2
        assert sample_recipes[0]["name"] in data["db"]["recipeLibrary"]

        # Verify recipes appear in history
        hist_resp = auth_client.get("/api/recipes/history")
        assert hist_resp.status_code == 200
        hist_data = hist_resp.get_json()
        assert len(hist_data["history"]) == 2

def test_api_save_preferences(auth_client):
    payload = {
        "allergies": "No tree nuts",
        "dietaryPreferences": "Mediterranean focus, high olive oil",
        "dinersCount": 4,
        "defaultMealTime": "07:00 PM",
        "defaultGroceryTime": "10:30 AM",
        "skipWelcomePage": True
    }
    response = auth_client.post("/api/preferences", json=payload)
    assert response.status_code == 200
    data = response.get_json()
    assert data["success"] is True
    prefs = data["db"]["preferences"]
    assert prefs["allergies"] == "No tree nuts"
    assert prefs["dietaryPreferences"] == "Mediterranean focus, high olive oil"
    assert prefs["dinersCount"] == 4
    assert prefs["defaultMealTime"] == "07:00 PM"
    assert prefs["defaultGroceryTime"] == "10:30 AM"
    assert prefs["skipWelcomePage"] is True

def test_api_skip_welcome_fast_toggle(auth_client):
    response = auth_client.post("/api/preferences/skip-welcome", json={"skip": True})
    assert response.status_code == 200
    assert response.get_json()["skipWelcomePage"] is True

    # Check persistence
    data_resp = auth_client.get("/api/data")
    assert data_resp.get_json()["db"]["preferences"]["skipWelcomePage"] is True

def test_api_personal_key_override_lifecycle(auth_client):
    # Save personal key
    save_resp = auth_client.post("/api/settings/api-key", json={"apiKey": "AIzaSyPersonal12345"})
    assert save_resp.status_code == 200
    assert save_resp.get_json()["apiKeyStatus"]["activeKeyType"] == "personal"
    assert save_resp.get_json()["apiKeyStatus"]["hasPersonalKey"] is True
    assert save_resp.get_json()["aiConfig"]["keyLast4"] == "2345"

    # Delete personal key
    del_resp = auth_client.delete("/api/settings/api-key")
    assert del_resp.status_code == 200
    assert del_resp.get_json()["apiKeyStatus"]["activeKeyType"] == "shared"
    assert del_resp.get_json()["apiKeyStatus"]["hasPersonalKey"] is False
    assert del_resp.get_json()["aiConfig"]["keyLast4"] is None

def test_api_toggle_favorite_and_rating(auth_client, sample_recipes):
    recipe = sample_recipes[0]
    
    # 1. Favorite recipe
    fav_resp = auth_client.post("/api/recipes/favorite", json={
        "recipeName": recipe["name"],
        "isFavorite": True,
        "recipeObj": recipe
    })
    assert fav_resp.status_code == 200
    fav_data = fav_resp.get_json()
    assert fav_data["isFavorite"] is True
    assert fav_data["rating"] == 5

def test_api_delete_recipes(auth_client, sample_recipes):
    recipe = sample_recipes[0]
    # First save recipe to library
    auth_client.post("/api/recipes/favorite", json={
        "recipeName": recipe["name"],
        "isFavorite": True,
        "recipeObj": recipe
    })

    # Delete recipe
    with patch("routes.api.trash_drive_file", return_value=True):
        del_resp = auth_client.delete("/api/recipes", json={
            "recipeNames": [recipe["name"]]
        })
    assert del_resp.status_code == 200
    del_data = del_resp.get_json()
    assert del_data["success"] is True
    assert del_data["deletedCount"] == 1
    assert recipe["name"] not in del_data["db"]["recipeLibrary"]
    assert recipe["name"] not in del_data["db"]["recipeRatings"]

def test_api_interpret_imported_recipe(auth_client):
    mock_interpreted = {
        "name": "Quick Lemon Garlic Salmon",
        "description": "Zesty salmon seared in butter and garlic.",
        "prepTime": "10 mins",
        "cookTime": "15 mins",
        "ingredients": [
            {"name": "salmon fillets", "amount": 2, "unit": "pieces"},
            {"name": "garlic cloves", "amount": 3, "unit": "cloves"}
        ],
        "instructions": ["Season salmon.", "Pan sear in butter."]
    }

    with patch("routes.api.interpret_imported_recipe_ai", return_value=mock_interpreted):
        resp = auth_client.post("/api/recipes/import/interpret", json={
            "title": "Quick Lemon Garlic Salmon",
            "rawText": "Salmon fillets with garlic, butter and lemon juice."
        })
    assert resp.status_code == 200
    data = resp.get_json()
    assert data["success"] is True
    assert data["recipe"]["name"] == "Quick Lemon Garlic Salmon"
    assert len(data["recipe"]["ingredients"]) == 2

def test_api_save_imported_recipe(auth_client):
    recipe_payload = {
        "name": "Grandma's Meatballs",
        "description": "Tender beef meatballs simmered in marinara.",
        "prepTime": "20 mins",
        "cookTime": "30 mins",
        "ingredients": [
            {"name": "ground beef", "amount": 1.5, "unit": "lbs"}
        ],
        "instructions": ["Mix ingredients.", "Bake at 375F."]
    }

    resp = auth_client.post("/api/recipes/import/save", json={
        "recipe": recipe_payload,
        "isFavorite": True
    })
    assert resp.status_code == 200
    data = resp.get_json()
    assert data["success"] is True
    assert data["recipe"]["name"] == "Grandma's Meatballs"
    assert data["isFavorite"] is True
    assert "Grandma's Meatballs" in data["db"]["recipeLibrary"]
    assert data["db"]["recipeRatings"]["Grandma's Meatballs"]["isFavorite"] is True


