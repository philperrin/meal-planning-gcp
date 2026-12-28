/**
 * REST API Client for the Meal Planning Assistant.
 * Pure fetch() client covering MHDV standard baseline endpoints
 * (/api/auth/*, /api/profile*, /api/account/*) and Meal Planning domain endpoints.
 */

const apiClient = {
  async _request(endpoint, method = "GET", body = null) {
    const options = {
      method,
      headers: {
        "Content-Type": "application/json",
      },
      credentials: "same-origin",
    };
    if (body !== null && method !== "GET") {
      options.body = JSON.stringify(body);
    }

    try {
      const response = await fetch(endpoint, options);
      const data = await response.json();
      if (!response.ok || data.success === false) {
        throw new Error(data.error || `HTTP ${response.status}: Request failed`);
      }
      return data;
    } catch (err) {
      console.error(`API Error [${method} ${endpoint}]:`, err);
      throw err;
    }
  },

  // ---- MHDV Standard Auth, Profile, BYOK & Account Endpoints ----
  getAuthMe() {
    return this._request("/api/auth/me");
  },

  logout() {
    return this._request("/api/auth/logout", "POST", {});
  },

  devLogin() {
    return this._request("/api/auth/dev-login", "POST", {});
  },

  getProfile() {
    return this._request("/api/profile");
  },

  updateProfile(displayName) {
    return this._request("/api/profile", "PATCH", { displayName });
  },

  saveProfileAiKey(provider, modelTier, apiKey) {
    return this._request("/api/profile/ai-key", "PUT", {
      provider,
      modelTier,
      apiKey: apiKey || "",
    });
  },

  testProfileAiKey(provider, modelTier, apiKey) {
    return this._request("/api/profile/ai-key/test", "POST", {
      provider,
      modelTier,
      apiKey: apiKey || "",
    });
  },

  deleteProfileAiKey() {
    return this._request("/api/profile/ai-key", "DELETE");
  },

  deleteAccount(confirmText, deleteDriveDocs = false) {
    return this._request("/api/account", "DELETE", {
      confirm: confirmText,
      deleteDriveDocs: !!deleteDriveDocs,
    });
  },

  // ---- Meal Planning Domain Endpoints ----
  loadAppData() {
    return this._request("/api/data");
  },

  savePreferences(preferences) {
    return this._request("/api/preferences", "POST", { preferences });
  },

  setSkipWelcomePreference(skip) {
    return this._request("/api/preferences/skip-welcome", "POST", { skip });
  },

  generateMealPlanServer(mealCount, planPreferences, reusedRecipeNames, selectedTags, lockedIndices, pantryIngredients) {
    return this._request("/api/meal-plan/generate", "POST", {
      mealCount,
      planPreferences,
      reusedRecipeNames,
      selectedTags,
      lockedIndices,
      pantryIngredients,
    });
  },

  rerollSingleRecipeServer(targetIndex, existingRecipes, planPreferences, selectedTags, pantryIngredients) {
    return this._request("/api/meal-plan/reroll", "POST", {
      targetIndex,
      existingRecipes,
      planPreferences,
      selectedTags,
      pantryIngredients,
    });
  },

  saveActiveMealPlanServer(recipesList) {
    return this._request("/api/meal-plan/active", "PUT", { recipes: recipesList });
  },

  approveMealPlanServer(approvedMealsWithDates) {
    return this._request("/api/meal-plan/approve", "POST", { approvedMealsWithDates });
  },

  createRecipeDocServer(recipeName) {
    return this._request("/api/recipes/create-doc", "POST", { recipeName });
  },

  getRecipeHistory() {
    return this._request("/api/recipes/history");
  },

  toggleFavoriteRecipeServer(recipeName, isFavorite, recipeObj) {
    return this._request("/api/recipes/favorite", "POST", {
      recipeName,
      isFavorite,
      recipeObj,
    });
  },

  setRecipeRating(recipeName, rating) {
    return this._request("/api/recipes/rating", "POST", { recipeName, rating });
  },

  syncShoppingChecklistServer(checkedItems, customItems) {
    return this._request("/api/shopping/sync", "POST", { checkedItems, customItems });
  },

  deleteRecipes(recipeNames) {
    return this._request("/api/recipes", "DELETE", { recipeNames });
  },

  interpretImportedRecipe(title, rawText) {
    return this._request("/api/recipes/import/interpret", "POST", { title, rawText });
  },

  saveImportedRecipe(recipe, isFavorite) {
    return this._request("/api/recipes/import/save", "POST", { recipe, isFavorite });
  },
};
