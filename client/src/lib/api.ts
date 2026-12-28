import type {
  AiModelTier,
  AiProvider,
  AppDataResponse,
  AuthMeResponse,
  CustomGroceryItem,
  HistoryItem,
  PublicAiConfig,
  Recipe,
  UserPreferences,
  UserProfile,
} from '@meal-planner/shared';

async function request<T>(url: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  getAuthMe: () => request<AuthMeResponse>('/api/auth/me'),
  logout: () => request<{ success: true }>('/api/auth/logout', 'POST', {}),
  devLogin: () => request<{ success: true }>('/api/auth/dev-login', 'POST', {}),

  getProfile: () =>
    request<{ success: true; profile: UserProfile; aiConfig: PublicAiConfig }>('/api/profile'),
  updateProfile: (displayName: string) =>
    request<{ success: true; profile: UserProfile }>('/api/profile', 'PATCH', { displayName }),
  saveAiKey: (provider: AiProvider, modelTier: AiModelTier, apiKey: string) =>
    request<{ success: true; aiConfig: PublicAiConfig }>('/api/profile/ai-key', 'PUT', {
      provider,
      modelTier,
      apiKey,
    }),
  testAiKey: (provider: AiProvider, modelTier: AiModelTier, apiKey: string) =>
    request<{ success: true; valid: boolean; provider: AiProvider; modelUsed: string }>(
      '/api/profile/ai-key/test',
      'POST',
      { provider, modelTier, apiKey }
    ),
  deleteAiKey: () => request<{ success: true; aiConfig: PublicAiConfig }>('/api/profile/ai-key', 'DELETE'),
  deleteAccount: (confirm: string, deleteDriveDocs: boolean) =>
    request<{ success: true; deleted: boolean }>('/api/account', 'DELETE', {
      confirm,
      deleteDriveDocs,
    }),

  loadAppData: () => request<AppDataResponse>('/api/data'),
  savePreferences: (preferences: UserPreferences) =>
    request<{ success: true; db: AppDataResponse['db'] }>('/api/preferences', 'POST', { preferences }),
  setSkipWelcome: (skip: boolean) =>
    request<{ success: true; skipWelcomePage: boolean }>('/api/preferences/skip-welcome', 'POST', { skip }),

  generateMealPlan: (payload: {
    mealCount: number;
    planPreferences: string;
    reusedRecipeNames: string[];
    selectedTags: string[];
    lockedIndices: number[];
    pantryIngredients: string[];
  }) => request<{ success: true; db: AppDataResponse['db'] }>('/api/meal-plan/generate', 'POST', payload),

  rerollRecipe: (payload: {
    targetIndex: number;
    existingRecipes: Recipe[];
    planPreferences: string;
    selectedTags: string[];
    pantryIngredients: string[];
  }) =>
    request<{ success: true; newRecipe: Recipe; targetIndex: number; db: AppDataResponse['db'] }>(
      '/api/meal-plan/reroll',
      'POST',
      payload
    ),

  saveActiveMealPlan: (recipes: Recipe[]) =>
    request<{ success: true; db: AppDataResponse['db'] }>('/api/meal-plan/active', 'PUT', { recipes }),

  approveMealPlan: (approvedMealsWithDates: Array<{ name: string; date: string }>) =>
    request<{ success: true; db: AppDataResponse['db'] }>('/api/meal-plan/approve', 'POST', {
      approvedMealsWithDates,
    }),

  syncShoppingChecklist: (checkedItems: string[], customItems: CustomGroceryItem[]) =>
    request<{ success: true; timestamp: string }>('/api/shopping/sync', 'POST', { checkedItems, customItems }),

  getHistory: () =>
    request<{
      success: true;
      history: HistoryItem[];
      favorites: HistoryItem[];
      ratings: Record<string, { isFavorite: boolean; rating: number }>;
      library: Record<string, Recipe>;
    }>('/api/recipes/history'),

  createRecipeDoc: (recipeName: string) =>
    request<{ success: true; docUrl: string; docId: string }>('/api/recipes/create-doc', 'POST', { recipeName }),

  toggleFavorite: (recipeName: string, isFavorite: boolean, recipeObj?: Recipe) =>
    request<{ success: true; isFavorite: boolean; rating: number }>('/api/recipes/favorite', 'POST', {
      recipeName,
      isFavorite,
      recipeObj,
    }),

  deleteRecipes: (recipeNames: string[]) =>
    request<{ success: true; deletedCount: number; trashedDocCount: number }>('/api/recipes', 'DELETE', {
      recipeNames,
    }),

  interpretImportedRecipe: (title: string, rawText: string) =>
    request<{ success: true; recipe: Recipe }>('/api/recipes/import/interpret', 'POST', { title, rawText }),

  saveImportedRecipe: (recipe: Recipe, isFavorite: boolean) =>
    request<{ success: true; recipe: Recipe }>('/api/recipes/import/save', 'POST', { recipe, isFavorite }),
};
