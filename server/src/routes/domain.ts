import { Router, type Request, type Response } from 'express';
import {
  ApprovePlanSchema,
  GeneratePlanSchema,
  PreferencesSchema,
  RecipeSchema,
  RerollRecipeSchema,
  defaultPreferences,
  type HistoryItem,
  type MealPlan,
  type Recipe,
  type RecipeRating,
} from '@meal-planner/shared';
import { config } from '../config.js';
import { requireAuth, requireGoogleAuth } from '../middleware/auth.js';
import { getDataStore } from '../services/dataStore.js';
import {
  HttpError,
  generateMealPlanAi,
  interpretImportedRecipeAi,
  rerollSingleRecipeAi,
} from '../services/ai.js';
import {
  createRecipeGoogleDoc,
  scheduleApprovedMeals,
  trashDriveFile,
} from '../services/googleWorkspace.js';
import { enforceStarterAiRateLimit } from '../utils/rateLimit.js';
import { resolveEffectiveAi } from './auth.js';

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.ip || 'unknown';
}

async function buildLegacyCompatibleDb(uid: string) {
  const store = getDataStore();
  const user = await store.ensureUser(uid);
  const recipes = await store.listRecipes(uid);
  const mealPlan = await store.getActiveMealPlan(uid);

  const recipeLibrary: Record<string, Recipe> = {};
  const recipeRatings: Record<string, RecipeRating> = {};
  for (const r of recipes) {
    recipeLibrary[r.name] = r;
    if (r.isFavorite || r.rating > 0) {
      recipeRatings[r.name] = {
        isFavorite: r.isFavorite,
        rating: r.rating,
        favoritedAt: r.favoritedAt ?? null,
        ratedAt: r.ratedAt ?? null,
      };
    }
  }

  return {
    schemaVersion: config.schemaVersion,
    appVersion: config.appVersion,
    preferences: user.preferences || defaultPreferences(),
    mealPlan,
    recipeRatings,
    recipeLibrary,
    lastUpdated: user.updatedAt || new Date().toISOString(),
  };
}

export function createDomainRouter(): Router {
  const router = Router();

  router.get('/api/data', async (req: Request, res: Response) => {
    const authenticated = Boolean(req.auth?.uid);
    const uid = req.auth?.uid ?? null;
    const ai = await resolveEffectiveAi(uid);

    const db = authenticated && uid
      ? await buildLegacyCompatibleDb(uid)
      : {
          schemaVersion: config.schemaVersion,
          appVersion: config.appVersion,
          preferences: defaultPreferences(),
          mealPlan: null,
          recipeRatings: {},
          recipeLibrary: {},
          lastUpdated: new Date().toISOString(),
        };

    res.json({
      success: true,
      authenticated,
      appEnv: config.appEnv,
      appVersion: config.appVersion,
      schemaVersion: config.schemaVersion,
      hasApiKey: ai.keyType !== 'none',
      aiConfig: ai.publicConfig,
      db,
    });
  });

  router.post('/api/preferences', requireAuth, async (req: Request, res: Response) => {
    const uid = req.auth!.uid;
    const raw = req.body?.preferences ?? req.body ?? {};
    const parsed = PreferencesSchema.safeParse(raw);
    if (!parsed.success) {
      throw new HttpError(parsed.error.issues[0]?.message || 'Invalid preferences payload.', 400);
    }

    await getDataStore().updatePreferences(uid, parsed.data);
    const db = await buildLegacyCompatibleDb(uid);
    res.json({ success: true, db });
  });

  router.post('/api/preferences/skip-welcome', requireAuth, async (req: Request, res: Response) => {
    const uid = req.auth!.uid;
    const skip = Boolean(req.body?.skip);
    await getDataStore().setSkipWelcome(uid, skip);
    res.json({ success: true, skipWelcomePage: skip });
  });

  router.post('/api/meal-plan/generate', async (req: Request, res: Response) => {
    const parsed = GeneratePlanSchema.safeParse(req.body || {});
    if (!parsed.success) {
      throw new HttpError(parsed.error.issues[0]?.message || 'Invalid meal plan request.', 400);
    }

    const { mealCount, planPreferences, reusedRecipeNames, selectedTags, lockedIndices, pantryIngredients } = parsed.data;
    const authenticated = Boolean(req.auth?.uid);
    const uid = req.auth?.uid ?? null;
    const store = getDataStore();

    const db = authenticated && uid
      ? await buildLegacyCompatibleDb(uid)
      : {
          schemaVersion: config.schemaVersion,
          appVersion: config.appVersion,
          preferences: defaultPreferences(),
          mealPlan: null as MealPlan | null,
          recipeRatings: {},
          recipeLibrary: {} as Record<string, Recipe>,
          lastUpdated: new Date().toISOString(),
        };

    const existingRecipes = db.mealPlan?.recipes || [];
    const lockedMap = new Map<number, Recipe>();
    const lockedNames: string[] = [];

    for (const idx of lockedIndices) {
      if (idx >= 0 && idx < existingRecipes.length && idx < mealCount) {
        const rec = existingRecipes[idx];
        if (rec?.name) {
          lockedMap.set(idx, rec);
          lockedNames.push(rec.name);
        }
      }
    }

    const resolvedReused: Recipe[] = [];
    for (const name of reusedRecipeNames) {
      const cached = db.recipeLibrary[name];
      if (!cached) continue;
      const cloned: Recipe = JSON.parse(JSON.stringify(cached));
      const origDiners = cached.originalDiners || db.preferences.dinersCount || 4;
      const currDiners = db.preferences.dinersCount || 4;
      if (origDiners !== currDiners && Array.isArray(cloned.ingredients)) {
        cloned.ingredients = cloned.ingredients.map((ing) => ({
          ...ing,
          amount: Math.round(((ing.amount * currDiners) / origDiners) * 100) / 100,
        }));
      }
      cloned.isReused = true;
      resolvedReused.push(cloned);
    }

    const maxReused = Math.max(0, mealCount - lockedMap.size);
    const reusedToInclude = resolvedReused.slice(0, maxReused);
    const remainingCount = mealCount - (lockedMap.size + reusedToInclude.length);

    let newlyGenerated: Recipe[] = [];
    if (remainingCount > 0) {
      const ai = await resolveEffectiveAi(uid);
      if (!ai.apiKey) {
        throw new HttpError('AI API key is not configured. Please supply a key in Profile & Settings.', 400);
      }

      enforceStarterAiRateLimit({
        keyType: ai.keyType,
        authenticated,
        uid,
        clientIp: getClientIp(req),
      });

      const avoidNames = Array.from(new Set([...reusedToInclude.map((r) => r.name), ...lockedNames]));
      newlyGenerated = await generateMealPlanAi({
        remainingCount,
        preferences: db.preferences,
        planPreferences,
        selectedTags,
        avoidNames,
        pantryIngredients,
        provider: ai.provider,
        modelTier: ai.modelTier,
        apiKey: ai.apiKey,
        keyType: ai.keyType === 'personal' ? 'personal' : 'shared',
      });
    }

    const pool = [...reusedToInclude, ...newlyGenerated];
    const finalRecipes: Recipe[] = [];
    let poolIdx = 0;
    for (let i = 0; i < mealCount; i++) {
      if (lockedMap.has(i)) {
        finalRecipes.push(lockedMap.get(i)!);
      } else if (poolIdx < pool.length) {
        finalRecipes.push(pool[poolIdx++]);
      }
    }

    const newPlan: MealPlan = {
      recipes: finalRecipes,
      approved: false,
      selectedTags,
      pantryIngredients,
      lockedIndices: Array.from(lockedMap.keys()),
      generatedAt: new Date().toISOString(),
      executionResult: null,
    };

    if (authenticated && uid) {
      await store.updatePreferences(uid, { ...db.preferences, pantryIngredients });
      await store.saveActiveMealPlan(uid, newPlan);
      await store.upsertRecipes(
        uid,
        finalRecipes.map((r) => ({ ...r, originalDiners: db.preferences.dinersCount || 4 }))
      );
      const refreshed = await buildLegacyCompatibleDb(uid);
      res.json({ success: true, db: refreshed });
      return;
    }

    db.mealPlan = newPlan;
    res.json({ success: true, db });
  });

  router.post('/api/meal-plan/reroll', async (req: Request, res: Response) => {
    const parsed = RerollRecipeSchema.safeParse(req.body || {});
    if (!parsed.success) {
      throw new HttpError(parsed.error.issues[0]?.message || 'Invalid reroll request.', 400);
    }

    const { targetIndex, existingRecipes, planPreferences, selectedTags, pantryIngredients } = parsed.data;
    const authenticated = Boolean(req.auth?.uid);
    const uid = req.auth?.uid ?? null;
    const store = getDataStore();
    const user = authenticated && uid ? await store.ensureUser(uid) : null;
    const prefs = user?.preferences || defaultPreferences();

    const ai = await resolveEffectiveAi(uid);
    if (!ai.apiKey) {
      throw new HttpError('AI API key is not configured. Please supply a key in Profile & Settings.', 400);
    }

    enforceStarterAiRateLimit({
      keyType: ai.keyType,
      authenticated,
      uid,
      clientIp: getClientIp(req),
    });

    const newRecipe = await rerollSingleRecipeAi({
      targetIndex,
      existingRecipes,
      preferences: prefs,
      planPreferences,
      selectedTags,
      pantryIngredients,
      provider: ai.provider,
      modelTier: ai.modelTier,
      apiKey: ai.apiKey,
      keyType: ai.keyType === 'personal' ? 'personal' : 'shared',
    });

    if (authenticated && uid) {
      const plan = (await store.getActiveMealPlan(uid)) ?? {
        recipes: [...existingRecipes],
        approved: false,
        selectedTags,
        pantryIngredients,
        lockedIndices: [],
        generatedAt: new Date().toISOString(),
        executionResult: null,
      };
      if (targetIndex < plan.recipes.length) {
        plan.recipes[targetIndex] = newRecipe;
      } else {
        plan.recipes.push(newRecipe);
      }
      await store.saveActiveMealPlan(uid, plan);
      await store.upsertRecipes(uid, [{ ...newRecipe, originalDiners: prefs.dinersCount || 4 }]);
      const db = await buildLegacyCompatibleDb(uid);
      res.json({ success: true, newRecipe, targetIndex, db });
      return;
    }

    const recipes = [...existingRecipes];
    if (targetIndex < recipes.length) recipes[targetIndex] = newRecipe;
    else recipes.push(newRecipe);

    res.json({
      success: true,
      newRecipe,
      targetIndex,
      db: {
        schemaVersion: config.schemaVersion,
        appVersion: config.appVersion,
        preferences: prefs,
        mealPlan: {
          recipes,
          approved: false,
          selectedTags,
          pantryIngredients,
          lockedIndices: [],
          generatedAt: new Date().toISOString(),
          executionResult: null,
        },
        recipeRatings: {},
        recipeLibrary: {},
        lastUpdated: new Date().toISOString(),
      },
    });
  });

  router.put('/api/meal-plan/active', requireAuth, async (req: Request, res: Response) => {
    const uid = req.auth!.uid;
    const recipes = req.body?.recipes;
    if (!Array.isArray(recipes)) {
      throw new HttpError('Invalid recipes list format.', 400);
    }

    const store = getDataStore();
    const existing = await store.getActiveMealPlan(uid);
    const updated: MealPlan = {
      recipes,
      approved: false,
      selectedTags: existing?.selectedTags ?? [],
      pantryIngredients: existing?.pantryIngredients ?? [],
      lockedIndices: existing?.lockedIndices ?? [],
      generatedAt: existing?.generatedAt ?? new Date().toISOString(),
      executionResult: existing?.executionResult ?? null,
    };

    await store.saveActiveMealPlan(uid, updated);
    await store.upsertRecipes(uid, recipes.filter((r: Recipe) => r?.name));
    const db = await buildLegacyCompatibleDb(uid);
    res.json({ success: true, db });
  });

  router.post('/api/meal-plan/approve', requireGoogleAuth, async (req: Request, res: Response) => {
    const parsed = ApprovePlanSchema.safeParse(req.body || {});
    if (!parsed.success) {
      throw new HttpError(parsed.error.issues[0]?.message || 'Please approve at least one recipe.', 400);
    }

    const uid = req.auth!.uid;
    const store = getDataStore();
    const user = await store.ensureUser(uid);
    const plan = await store.getActiveMealPlan(uid);
    if (!plan || !plan.recipes?.length) {
      throw new HttpError('No active meal plan found to approve.', 400);
    }

    const execResult = await scheduleApprovedMeals({
      approvedMealsWithDates: parsed.data.approvedMealsWithDates,
      allRecipes: plan.recipes,
      preferences: user.preferences,
      tokens: req.auth!.oauthTokens!,
    });

    await store.upsertRecipes(
      uid,
      parsed.data.approvedMealsWithDates.map((item) => ({
        name: item.name,
        lastScheduledDate: item.date,
      }))
    );

    plan.approved = true;
    plan.executionResult = execResult;
    plan.shoppingList = execResult.shoppingList;
    await store.saveActiveMealPlan(uid, plan);

    const db = await buildLegacyCompatibleDb(uid);
    res.json({ success: true, db });
  });

  router.post('/api/shopping/sync', requireAuth, async (req: Request, res: Response) => {
    const uid = req.auth!.uid;
    const checkedItems = Array.isArray(req.body?.checkedItems) ? req.body.checkedItems : [];
    const customItems = Array.isArray(req.body?.customItems) ? req.body.customItems : [];
    const timestamp = await getDataStore().syncShoppingChecklist(uid, checkedItems, customItems);
    res.json({
      success: true,
      timestamp,
      checkedCount: checkedItems.length,
      customCount: customItems.length,
    });
  });

  router.get('/api/recipes/history', requireAuth, async (req: Request, res: Response) => {
    const uid = req.auth!.uid;
    const recipes = await getDataStore().listRecipes(uid);
    const library: Record<string, Recipe> = {};
    const ratings: Record<string, RecipeRating> = {};

    const items: HistoryItem[] = recipes.map((r) => {
      library[r.name] = r;
      if (r.isFavorite || r.rating > 0) {
        ratings[r.name] = {
          isFavorite: r.isFavorite,
          rating: r.rating,
          favoritedAt: r.favoritedAt ?? null,
          ratedAt: r.ratedAt ?? null,
        };
      }
      const ts = r.lastScheduledDate ? Date.parse(r.lastScheduledDate) || 0 : 0;
      return {
        id: r.id,
        name: r.name,
        date: r.lastScheduledDate || 'Previously Planned',
        description: r.description || '',
        prepTime: r.prepTime || '',
        cookTime: r.cookTime || '',
        url: r.docUrl || '',
        docUrl: r.docUrl || '',
        fileId: r.docId || '',
        isFavorite: r.isFavorite || r.rating > 0,
        rating: r.rating || (r.isFavorite ? 5 : 0),
        scheduledTime: ts,
      };
    });

    const history = [...items].sort((a, b) => b.scheduledTime - a.scheduledTime).slice(0, 50);
    const favorites = items
      .filter((i) => i.isFavorite || i.rating > 0)
      .sort((a, b) => b.rating - a.rating || b.scheduledTime - a.scheduledTime)
      .slice(0, 50);

    res.json({ success: true, history, favorites, ratings, library });
  });

  router.post('/api/recipes/create-doc', requireGoogleAuth, async (req: Request, res: Response) => {
    const uid = req.auth!.uid;
    const recipeName = String(req.body?.recipeName || '').trim();
    if (!recipeName) throw new HttpError('Recipe name is required.', 400);

    const store = getDataStore();
    const user = await store.ensureUser(uid);
    const recipe = await store.getRecipeByName(uid, recipeName);
    if (!recipe) throw new HttpError(`Recipe '${recipeName}' not found in library.`, 404);

    const docResult = await createRecipeGoogleDoc({
      recipeName,
      recipe,
      dinersCount: user.preferences.dinersCount || 4,
      tokens: req.auth!.oauthTokens!,
    });

    await store.upsertRecipes(uid, [{ name: recipeName, docUrl: docResult.docUrl, docId: docResult.docId }]);
    res.json(docResult);
  });

  router.post('/api/recipes/favorite', requireAuth, async (req: Request, res: Response) => {
    const uid = req.auth!.uid;
    const recipeName = String(req.body?.recipeName || '').trim();
    if (!recipeName) throw new HttpError('Recipe name is required.', 400);
    const isFavorite = Boolean(req.body?.isFavorite);
    const recipeObj = req.body?.recipeObj && typeof req.body.recipeObj === 'object' ? req.body.recipeObj : undefined;

    const result = await getDataStore().setRecipeFavorite(uid, recipeName, isFavorite, recipeObj);
    const db = await buildLegacyCompatibleDb(uid);
    res.json({
      success: true,
      isFavorite: result.isFavorite,
      rating: result.rating,
      recipeRatings: db.recipeRatings,
      recipeLibrary: db.recipeLibrary,
    });
  });

  router.post('/api/recipes/rating', requireAuth, async (req: Request, res: Response) => {
    const uid = req.auth!.uid;
    const recipeName = String(req.body?.recipeName || '').trim();
    if (!recipeName) throw new HttpError('Recipe name is required.', 400);
    const rating = Number(req.body?.rating || 0);

    const result = await getDataStore().setRecipeRating(uid, recipeName, rating);
    const db = await buildLegacyCompatibleDb(uid);
    res.json({
      success: true,
      rating: result.rating,
      isFavorite: result.isFavorite,
      recipeRatings: db.recipeRatings,
    });
  });

  router.delete('/api/recipes', requireAuth, async (req: Request, res: Response) => {
    const uid = req.auth!.uid;
    const rawNames = req.body?.recipeNames;
    const names: string[] = Array.isArray(rawNames) ? rawNames : typeof rawNames === 'string' ? [rawNames] : [];
    if (!names.length) throw new HttpError('At least one recipe name must be provided for deletion.', 400);

    const { deletedCount, docIds } = await getDataStore().deleteRecipes(uid, names);
    let trashedDocCount = 0;
    if (req.auth!.oauthTokens?.access_token) {
      for (const docId of docIds) {
        if (await trashDriveFile(docId, req.auth!.oauthTokens)) trashedDocCount++;
      }
    }

    const db = await buildLegacyCompatibleDb(uid);
    res.json({ success: true, deletedCount, trashedDocCount, db });
  });

  router.post('/api/recipes/import/interpret', requireAuth, async (req: Request, res: Response) => {
    const uid = req.auth!.uid;
    const title = String(req.body?.title || '').trim();
    const rawText = String(req.body?.rawText || '').trim();
    if (!rawText) throw new HttpError('Recipe text or notes cannot be empty.', 400);

    const ai = await resolveEffectiveAi(uid);
    if (!ai.apiKey) {
      throw new HttpError('AI API key is not configured. Please supply a key in Profile & Settings.', 400);
    }

    enforceStarterAiRateLimit({
      keyType: ai.keyType,
      authenticated: true,
      uid,
      clientIp: getClientIp(req),
    });

    const recipe = await interpretImportedRecipeAi({
      title,
      rawText,
      provider: ai.provider,
      modelTier: ai.modelTier,
      apiKey: ai.apiKey,
      keyType: ai.keyType === 'personal' ? 'personal' : 'shared',
    });

    res.json({ success: true, recipe });
  });

  router.post('/api/recipes/import/save', requireAuth, async (req: Request, res: Response) => {
    const uid = req.auth!.uid;
    const parsed = RecipeSchema.safeParse(req.body?.recipe);
    if (!parsed.success) {
      throw new HttpError('Valid recipe data with a name is required.', 400);
    }

    const isFavorite = Boolean(req.body?.isFavorite);
    const store = getDataStore();
    const user = await store.ensureUser(uid);
    const today = new Date().toISOString().slice(0, 10);

    await store.upsertRecipes(uid, [
      {
        ...parsed.data,
        originalDiners: user.preferences.dinersCount || 4,
        lastScheduledDate: today,
        isFavorite,
        rating: isFavorite ? 5 : 0,
      },
    ]);

    const db = await buildLegacyCompatibleDb(uid);
    res.json({
      success: true,
      recipe: db.recipeLibrary[parsed.data.name],
      isFavorite,
      db,
    });
  });

  return router;
}
