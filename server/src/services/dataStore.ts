import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Firestore } from '@google-cloud/firestore';
import {
  defaultAiConfig,
  defaultPreferences,
  type AiModelTier,
  type AiProvider,
  type CustomGroceryItem,
  type MealPlan,
  type Recipe,
  type RecipeRating,
  type UserDoc,
  type UserPreferences,
} from '@meal-planner/shared';
import { config } from '../config.js';

export interface StoredRecipeRecord extends Recipe {
  id: string;
  normalizedName: string;
  isFavorite: boolean;
  rating: number;
  favoritedAt?: string | null;
  ratedAt?: string | null;
  updatedAt: string;
}

export interface UserExportArchive {
  exportedAt: string;
  app: 'meal-planner';
  appVersion: string;
  schemaVersion: number;
  profile: {
    uid: string;
    email: string;
    displayName: string;
    photoUrl: string | null;
    createdAt?: string;
    updatedAt?: string;
    lastLoginAt?: string;
    loginCount?: number;
  };
  aiSettings: {
    provider: AiProvider;
    modelTier: AiModelTier;
    hasCustomApiKey: boolean;
    keyLast4: string | null;
    updatedAt: string | null;
  };
  data: {
    preferences: UserPreferences;
    mealPlan: MealPlan | null;
    recipeLibrary: Record<string, Recipe>;
    recipeRatings: Record<string, RecipeRating>;
    lastUpdated: string;
  };
}

export function normalizeRecipeId(name: string): string {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const hash = crypto.createHash('sha1').update(name.toLowerCase().trim()).digest('hex').slice(0, 8);
  return `${slug || 'recipe'}-${hash}`;
}

function emitNewUserAlert(uid: string, email: string, displayName: string, timestamp: string): void {
  try {
    console.log(
      JSON.stringify({
        severity: 'NOTICE',
        event: 'NEW_USER_SIGNUP',
        alert_tag: '[NEW_USER_ALERT]',
        app_name: 'meal-planner',
        uid,
        user_email: email,
        user_name: displayName,
        timestamp,
        message: `[NEW_USER_ALERT] New meal-planner user signup: ${displayName} <${email}>`,
      })
    );
  } catch (err) {
    console.warn('Non-critical warning emitting [NEW_USER_ALERT]:', err);
  }
}

export interface DataStore {
  getUser(uid: string): Promise<UserDoc | null>;
  ensureUser(uid: string, defaults?: { email?: string; displayName?: string; photoUrl?: string | null }): Promise<UserDoc>;
  recordLogin(params: { uid: string; email: string; displayName: string; photoUrl?: string | null }): Promise<{ user: UserDoc; isNewUser: boolean }>;
  updateProfile(uid: string, displayName: string): Promise<UserDoc>;
  updateAiConfig(uid: string, aiConfig: UserDoc['aiConfig']): Promise<UserDoc>;
  clearAiKey(uid: string): Promise<UserDoc>;
  updatePreferences(uid: string, preferences: UserPreferences): Promise<UserPreferences>;
  setSkipWelcome(uid: string, skip: boolean): Promise<boolean>;
  markDriveMigrated(uid: string, backupFileId: string | null): Promise<void>;

  // Recipes
  listRecipes(uid: string): Promise<StoredRecipeRecord[]>;
  getRecipeByName(uid: string, name: string): Promise<StoredRecipeRecord | null>;
  upsertRecipes(uid: string, recipes: Array<Partial<StoredRecipeRecord> & { name: string }>): Promise<void>;
  setRecipeFavorite(uid: string, name: string, isFavorite: boolean, recipeObj?: Partial<Recipe>): Promise<{ isFavorite: boolean; rating: number }>;
  setRecipeRating(uid: string, name: string, rating: number): Promise<{ isFavorite: boolean; rating: number }>;
  deleteRecipes(uid: string, names: string[]): Promise<{ deletedCount: number; docIds: string[] }>;

  // Active Meal Plan & Grocery Checklist
  getActiveMealPlan(uid: string): Promise<MealPlan | null>;
  saveActiveMealPlan(uid: string, plan: MealPlan): Promise<MealPlan>;
  syncShoppingChecklist(uid: string, checkedItems: string[], customItems: CustomGroceryItem[]): Promise<string>;

  // Export & Permanent Account Deletion
  buildExportArchive(uid: string): Promise<UserExportArchive>;
  deleteUserAccount(uid: string): Promise<{ userDeleted: boolean; deletedRecipes: number; docIds: string[] }>;
}

// ==============================================================================
// Local JSON File DataStore (Offline Localhost Dev & Unit Tests)
// ==============================================================================

interface LocalUserBucket {
  user: UserDoc;
  recipes: Record<string, StoredRecipeRecord>;
  activeMealPlan: MealPlan | null;
}

export class LocalDataStore implements DataStore {
  constructor(private filePath: string = config.localDbPath) {}

  private readAll(): Record<string, LocalUserBucket> {
    if (!fs.existsSync(this.filePath)) return {};
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  private writeAll(data: Record<string, LocalUserBucket>): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(data, null, 2), 'utf8');
  }

  private getOrCreateBucket(all: Record<string, LocalUserBucket>, uid: string, defaults?: { email?: string; displayName?: string; photoUrl?: string | null }): LocalUserBucket {
    if (!all[uid]) {
      const now = new Date().toISOString();
      all[uid] = {
        user: {
          uid,
          email: defaults?.email || '',
          displayName: defaults?.displayName || defaults?.email || 'Meal Planner User',
          photoUrl: defaults?.photoUrl ?? null,
          aiConfig: defaultAiConfig(),
          preferences: defaultPreferences(),
          deletedRecipes: [],
          createdAt: now,
          updatedAt: now,
          lastLoginAt: now,
          loginCount: 1,
          driveMigratedAt: null,
          driveBackupFileId: null,
        },
        recipes: {},
        activeMealPlan: null,
      };
    }
    return all[uid];
  }

  async getUser(uid: string): Promise<UserDoc | null> {
    const all = this.readAll();
    return all[uid]?.user ?? null;
  }

  async ensureUser(uid: string, defaults?: { email?: string; displayName?: string; photoUrl?: string | null }): Promise<UserDoc> {
    const all = this.readAll();
    const bucket = this.getOrCreateBucket(all, uid, defaults);
    this.writeAll(all);
    return bucket.user;
  }

  async recordLogin(params: { uid: string; email: string; displayName: string; photoUrl?: string | null }): Promise<{ user: UserDoc; isNewUser: boolean }> {
    const all = this.readAll();
    const now = new Date().toISOString();
    const existing = all[params.uid];
    if (!existing) {
      const bucket = this.getOrCreateBucket(all, params.uid, params);
      this.writeAll(all);
      emitNewUserAlert(params.uid, params.email, bucket.user.displayName, now);
      return { user: bucket.user, isNewUser: true };
    }

    const u = existing.user;
    if (params.email) u.email = params.email;
    if (!u.displayName && params.displayName) u.displayName = params.displayName;
    if (params.photoUrl) u.photoUrl = params.photoUrl;
    u.lastLoginAt = now;
    u.updatedAt = now;
    u.loginCount = (u.loginCount || 0) + 1;
    this.writeAll(all);
    return { user: u, isNewUser: false };
  }

  async updateProfile(uid: string, displayName: string): Promise<UserDoc> {
    const all = this.readAll();
    const bucket = this.getOrCreateBucket(all, uid);
    bucket.user.displayName = displayName.trim();
    bucket.user.updatedAt = new Date().toISOString();
    this.writeAll(all);
    return bucket.user;
  }

  async updateAiConfig(uid: string, aiConfig: UserDoc['aiConfig']): Promise<UserDoc> {
    const all = this.readAll();
    const bucket = this.getOrCreateBucket(all, uid);
    bucket.user.aiConfig = aiConfig;
    bucket.user.updatedAt = new Date().toISOString();
    this.writeAll(all);
    return bucket.user;
  }

  async clearAiKey(uid: string): Promise<UserDoc> {
    const all = this.readAll();
    const bucket = this.getOrCreateBucket(all, uid);
    const tier = bucket.user.aiConfig?.modelTier || 'fast';
    bucket.user.aiConfig = {
      provider: 'gemini',
      modelTier: tier,
      encryptedApiKey: null,
      keyLast4: null,
      updatedAt: new Date().toISOString(),
    };
    bucket.user.updatedAt = new Date().toISOString();
    this.writeAll(all);
    return bucket.user;
  }

  async updatePreferences(uid: string, preferences: UserPreferences): Promise<UserPreferences> {
    const all = this.readAll();
    const bucket = this.getOrCreateBucket(all, uid);
    bucket.user.preferences = preferences;
    bucket.user.updatedAt = new Date().toISOString();
    this.writeAll(all);
    return preferences;
  }

  async setSkipWelcome(uid: string, skip: boolean): Promise<boolean> {
    const all = this.readAll();
    const bucket = this.getOrCreateBucket(all, uid);
    bucket.user.preferences = { ...(bucket.user.preferences || defaultPreferences()), skipWelcomePage: skip };
    bucket.user.updatedAt = new Date().toISOString();
    this.writeAll(all);
    return skip;
  }

  async markDriveMigrated(uid: string, backupFileId: string | null): Promise<void> {
    const all = this.readAll();
    const bucket = this.getOrCreateBucket(all, uid);
    bucket.user.driveMigratedAt = new Date().toISOString();
    bucket.user.driveBackupFileId = backupFileId;
    bucket.user.updatedAt = bucket.user.driveMigratedAt;
    this.writeAll(all);
  }

  async listRecipes(uid: string): Promise<StoredRecipeRecord[]> {
    const all = this.readAll();
    const bucket = all[uid];
    return bucket ? Object.values(bucket.recipes) : [];
  }

  async getRecipeByName(uid: string, name: string): Promise<StoredRecipeRecord | null> {
    const all = this.readAll();
    const bucket = all[uid];
    if (!bucket) return null;
    const id = normalizeRecipeId(name);
    return bucket.recipes[id] ?? Object.values(bucket.recipes).find((r) => r.name === name) ?? null;
  }

  async upsertRecipes(uid: string, recipes: Array<Partial<StoredRecipeRecord> & { name: string }>): Promise<void> {
    const all = this.readAll();
    const bucket = this.getOrCreateBucket(all, uid);
    const now = new Date().toISOString();
    const today = now.slice(0, 10);

    for (const r of recipes) {
      if (!r.name?.trim()) continue;
      const id = normalizeRecipeId(r.name);
      const prev = bucket.recipes[id];
      bucket.recipes[id] = {
        id,
        normalizedName: r.name.trim().toLowerCase(),
        name: r.name.trim(),
        description: r.description ?? prev?.description ?? '',
        prepTime: r.prepTime ?? prev?.prepTime ?? '15 mins',
        cookTime: r.cookTime ?? prev?.cookTime ?? '25 mins',
        ingredients: r.ingredients ?? prev?.ingredients ?? [],
        instructions: r.instructions ?? prev?.instructions ?? [],
        docUrl: r.docUrl ?? prev?.docUrl ?? '',
        docId: r.docId ?? prev?.docId ?? '',
        originalDiners: r.originalDiners ?? prev?.originalDiners ?? bucket.user.preferences.dinersCount ?? 4,
        lastScheduledDate: r.lastScheduledDate ?? prev?.lastScheduledDate ?? today,
        dateAdded: prev?.dateAdded ?? r.dateAdded ?? now,
        isFavorite: r.isFavorite ?? prev?.isFavorite ?? false,
        rating: r.rating ?? prev?.rating ?? 0,
        favoritedAt: r.favoritedAt ?? prev?.favoritedAt ?? null,
        ratedAt: r.ratedAt ?? prev?.ratedAt ?? null,
        updatedAt: now,
      };
    }

    bucket.user.updatedAt = now;
    this.writeAll(all);
  }

  async setRecipeFavorite(uid: string, name: string, isFavorite: boolean, recipeObj?: Partial<Recipe>): Promise<{ isFavorite: boolean; rating: number }> {
    const rating = isFavorite ? 5 : 0;
    const now = new Date().toISOString();
    await this.upsertRecipes(uid, [
      {
        ...(recipeObj || {}),
        name,
        isFavorite,
        rating,
        favoritedAt: isFavorite ? now : null,
      },
    ]);
    return { isFavorite, rating };
  }

  async setRecipeRating(uid: string, name: string, rating: number): Promise<{ isFavorite: boolean; rating: number }> {
    const clamped = Math.max(0, Math.min(5, Math.round(rating)));
    const isFavorite = clamped > 0;
    const now = new Date().toISOString();
    await this.upsertRecipes(uid, [
      {
        name,
        isFavorite,
        rating: clamped,
        ratedAt: now,
        favoritedAt: isFavorite ? now : null,
      },
    ]);
    return { isFavorite, rating: clamped };
  }

  async deleteRecipes(uid: string, names: string[]): Promise<{ deletedCount: number; docIds: string[] }> {
    const all = this.readAll();
    const bucket = this.getOrCreateBucket(all, uid);
    const nameSet = new Set(names);
    const docIds: string[] = [];
    let deletedCount = 0;

    for (const [id, rec] of Object.entries(bucket.recipes)) {
      if (nameSet.has(rec.name)) {
        if (rec.docId && !docIds.includes(rec.docId)) docIds.push(rec.docId);
        delete bucket.recipes[id];
        deletedCount++;
      }
    }

    if (bucket.activeMealPlan?.recipes) {
      bucket.activeMealPlan.recipes = bucket.activeMealPlan.recipes.filter((r) => !nameSet.has(r.name));
    }

    const deletedList = new Set(bucket.user.deletedRecipes ?? []);
    for (const n of names) deletedList.add(n);
    bucket.user.deletedRecipes = Array.from(deletedList);
    bucket.user.updatedAt = new Date().toISOString();
    this.writeAll(all);
    return { deletedCount, docIds };
  }

  async getActiveMealPlan(uid: string): Promise<MealPlan | null> {
    const all = this.readAll();
    return all[uid]?.activeMealPlan ?? null;
  }

  async saveActiveMealPlan(uid: string, plan: MealPlan): Promise<MealPlan> {
    const all = this.readAll();
    const bucket = this.getOrCreateBucket(all, uid);
    bucket.activeMealPlan = plan;
    bucket.user.updatedAt = new Date().toISOString();
    this.writeAll(all);
    return plan;
  }

  async syncShoppingChecklist(uid: string, checkedItems: string[], customItems: CustomGroceryItem[]): Promise<string> {
    const all = this.readAll();
    const bucket = this.getOrCreateBucket(all, uid);
    const now = new Date().toISOString();
    if (!bucket.activeMealPlan) {
      bucket.activeMealPlan = {
        recipes: [],
        approved: false,
        selectedTags: [],
        pantryIngredients: [],
        lockedIndices: [],
        generatedAt: now,
        executionResult: null,
      };
    }
    bucket.activeMealPlan.checkedItems = checkedItems;
    bucket.activeMealPlan.customItems = customItems;
    bucket.user.updatedAt = now;
    this.writeAll(all);
    return now;
  }

  async buildExportArchive(uid: string): Promise<UserExportArchive> {
    const user = await this.ensureUser(uid);
    const recipes = await this.listRecipes(uid);
    const mealPlan = await this.getActiveMealPlan(uid);
    const recipeLibrary: Record<string, Recipe> = {};
    const recipeRatings: Record<string, RecipeRating> = {};

    for (const rec of recipes) {
      recipeLibrary[rec.name] = rec;
      if (rec.isFavorite || rec.rating > 0) {
        recipeRatings[rec.name] = {
          isFavorite: rec.isFavorite,
          rating: rec.rating,
          favoritedAt: rec.favoritedAt ?? null,
          ratedAt: rec.ratedAt ?? null,
        };
      }
    }

    const ai = user.aiConfig || defaultAiConfig();
    const hasCustom = Boolean(ai.encryptedApiKey);

    return {
      exportedAt: new Date().toISOString(),
      app: 'meal-planner',
      appVersion: config.appVersion,
      schemaVersion: config.schemaVersion,
      profile: {
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        photoUrl: user.photoUrl ?? null,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
        lastLoginAt: user.lastLoginAt,
        loginCount: user.loginCount,
      },
      aiSettings: {
        provider: ai.provider,
        modelTier: ai.modelTier,
        hasCustomApiKey: hasCustom,
        keyLast4: hasCustom ? ai.keyLast4 : null,
        updatedAt: ai.updatedAt ?? null,
      },
      data: {
        preferences: user.preferences || defaultPreferences(),
        mealPlan,
        recipeLibrary,
        recipeRatings,
        lastUpdated: user.updatedAt || new Date().toISOString(),
      },
    };
  }

  async deleteUserAccount(uid: string): Promise<{ userDeleted: boolean; deletedRecipes: number; docIds: string[] }> {
    const all = this.readAll();
    const bucket = all[uid];
    if (!bucket) {
      return { userDeleted: false, deletedRecipes: 0, docIds: [] };
    }
    const docIds: string[] = [];
    const recipes = Object.values(bucket.recipes);
    for (const r of recipes) {
      if (r.docId && !docIds.includes(r.docId)) docIds.push(r.docId);
    }
    delete all[uid];
    this.writeAll(all);
    return { userDeleted: true, deletedRecipes: recipes.length, docIds };
  }
}

// ==============================================================================
// Cloud Firestore (Native Mode) DataStore
// ==============================================================================

export class FirestoreDataStore implements DataStore {
  private db: Firestore;
  private usersCollection: string;

  constructor(projectId = config.gcpProjectId, usersCollection = config.firestoreUsersCollection, client?: Firestore) {
    this.db = client ?? new Firestore({ projectId });
    this.usersCollection = usersCollection;
  }

  private userRef(uid: string) {
    return this.db.collection(this.usersCollection).doc(uid);
  }

  private recipesCol(uid: string) {
    return this.userRef(uid).collection('recipes');
  }

  private activePlanRef(uid: string) {
    return this.userRef(uid).collection('mealPlans').doc('active');
  }

  async getUser(uid: string): Promise<UserDoc | null> {
    const snap = await this.userRef(uid).get();
    if (!snap.exists) return null;
    const data = snap.data() as Partial<UserDoc>;
    return {
      uid,
      email: data.email || '',
      displayName: data.displayName || data.email || 'Meal Planner User',
      photoUrl: data.photoUrl ?? null,
      aiConfig: data.aiConfig ? { ...defaultAiConfig(), ...data.aiConfig } : defaultAiConfig(),
      preferences: data.preferences ? { ...defaultPreferences(), ...data.preferences } : defaultPreferences(),
      deletedRecipes: data.deletedRecipes ?? [],
      createdAt: data.createdAt,
      updatedAt: data.updatedAt,
      lastLoginAt: data.lastLoginAt,
      loginCount: data.loginCount ?? 1,
      driveMigratedAt: data.driveMigratedAt ?? null,
      driveBackupFileId: data.driveBackupFileId ?? null,
    };
  }

  async ensureUser(uid: string, defaults?: { email?: string; displayName?: string; photoUrl?: string | null }): Promise<UserDoc> {
    const existing = await this.getUser(uid);
    if (existing) return existing;
    const now = new Date().toISOString();
    const doc: UserDoc = {
      uid,
      email: defaults?.email || '',
      displayName: defaults?.displayName || defaults?.email || 'Meal Planner User',
      photoUrl: defaults?.photoUrl ?? null,
      aiConfig: defaultAiConfig(),
      preferences: defaultPreferences(),
      deletedRecipes: [],
      createdAt: now,
      updatedAt: now,
      lastLoginAt: now,
      loginCount: 1,
      driveMigratedAt: null,
      driveBackupFileId: null,
    };
    await this.userRef(uid).set(doc, { merge: true });
    return doc;
  }

  async recordLogin(params: { uid: string; email: string; displayName: string; photoUrl?: string | null }): Promise<{ user: UserDoc; isNewUser: boolean }> {
    const now = new Date().toISOString();
    const existing = await this.getUser(params.uid);
    if (!existing) {
      const doc: UserDoc = {
        uid: params.uid,
        email: params.email,
        displayName: params.displayName || params.email || 'Meal Planner User',
        photoUrl: params.photoUrl ?? null,
        aiConfig: defaultAiConfig(),
        preferences: defaultPreferences(),
        deletedRecipes: [],
        createdAt: now,
        updatedAt: now,
        lastLoginAt: now,
        loginCount: 1,
        driveMigratedAt: null,
        driveBackupFileId: null,
      };
      await this.userRef(params.uid).set(doc, { merge: true });
      emitNewUserAlert(params.uid, params.email, doc.displayName, now);
      return { user: doc, isNewUser: true };
    }

    const updated: UserDoc = {
      ...existing,
      email: params.email || existing.email,
      displayName: existing.displayName || params.displayName || params.email,
      photoUrl: params.photoUrl ?? existing.photoUrl ?? null,
      lastLoginAt: now,
      updatedAt: now,
      loginCount: (existing.loginCount || 0) + 1,
    };
    await this.userRef(params.uid).set(updated, { merge: true });
    return { user: updated, isNewUser: false };
  }

  async updateProfile(uid: string, displayName: string): Promise<UserDoc> {
    const user = await this.ensureUser(uid);
    user.displayName = displayName.trim();
    user.updatedAt = new Date().toISOString();
    await this.userRef(uid).set({ displayName: user.displayName, updatedAt: user.updatedAt }, { merge: true });
    return user;
  }

  async updateAiConfig(uid: string, aiConfig: UserDoc['aiConfig']): Promise<UserDoc> {
    const user = await this.ensureUser(uid);
    user.aiConfig = aiConfig;
    user.updatedAt = new Date().toISOString();
    await this.userRef(uid).set({ aiConfig, updatedAt: user.updatedAt }, { merge: true });
    return user;
  }

  async clearAiKey(uid: string): Promise<UserDoc> {
    const user = await this.ensureUser(uid);
    const tier = user.aiConfig?.modelTier || 'fast';
    const nextAi = {
      provider: 'gemini' as AiProvider,
      modelTier: tier,
      encryptedApiKey: null,
      keyLast4: null,
      updatedAt: new Date().toISOString(),
    };
    return this.updateAiConfig(uid, nextAi);
  }

  async updatePreferences(uid: string, preferences: UserPreferences): Promise<UserPreferences> {
    await this.ensureUser(uid);
    await this.userRef(uid).set({ preferences, updatedAt: new Date().toISOString() }, { merge: true });
    return preferences;
  }

  async setSkipWelcome(uid: string, skip: boolean): Promise<boolean> {
    const user = await this.ensureUser(uid);
    const preferences = { ...user.preferences, skipWelcomePage: skip };
    await this.updatePreferences(uid, preferences);
    return skip;
  }

  async markDriveMigrated(uid: string, backupFileId: string | null): Promise<void> {
    const now = new Date().toISOString();
    await this.userRef(uid).set(
      { driveMigratedAt: now, driveBackupFileId: backupFileId, updatedAt: now },
      { merge: true }
    );
  }

  async listRecipes(uid: string): Promise<StoredRecipeRecord[]> {
    const snap = await this.recipesCol(uid).get();
    return snap.docs.map((d) => d.data() as StoredRecipeRecord);
  }

  async getRecipeByName(uid: string, name: string): Promise<StoredRecipeRecord | null> {
    const id = normalizeRecipeId(name);
    const snap = await this.recipesCol(uid).doc(id).get();
    if (snap.exists) return snap.data() as StoredRecipeRecord;
    const all = await this.listRecipes(uid);
    return all.find((r) => r.name === name) ?? null;
  }

  async upsertRecipes(uid: string, recipes: Array<Partial<StoredRecipeRecord> & { name: string }>): Promise<void> {
    if (!recipes.length) return;
    const user = await this.ensureUser(uid);
    const now = new Date().toISOString();
    const today = now.slice(0, 10);

    // Chunk batched writes under Firestore's 500-op batch limit
    for (let i = 0; i < recipes.length; i += 400) {
      const slice = recipes.slice(i, i + 400);
      const batch = this.db.batch();
      for (const r of slice) {
        if (!r.name?.trim()) continue;
        const id = normalizeRecipeId(r.name);
        const ref = this.recipesCol(uid).doc(id);
        const existingSnap = await ref.get();
        const prev = existingSnap.exists ? (existingSnap.data() as StoredRecipeRecord) : undefined;
        const record: StoredRecipeRecord = {
          id,
          normalizedName: r.name.trim().toLowerCase(),
          name: r.name.trim(),
          description: r.description ?? prev?.description ?? '',
          prepTime: r.prepTime ?? prev?.prepTime ?? '15 mins',
          cookTime: r.cookTime ?? prev?.cookTime ?? '25 mins',
          ingredients: r.ingredients ?? prev?.ingredients ?? [],
          instructions: r.instructions ?? prev?.instructions ?? [],
          docUrl: r.docUrl ?? prev?.docUrl ?? '',
          docId: r.docId ?? prev?.docId ?? '',
          originalDiners: r.originalDiners ?? prev?.originalDiners ?? user.preferences.dinersCount ?? 4,
          lastScheduledDate: r.lastScheduledDate ?? prev?.lastScheduledDate ?? today,
          dateAdded: prev?.dateAdded ?? r.dateAdded ?? now,
          isFavorite: r.isFavorite ?? prev?.isFavorite ?? false,
          rating: r.rating ?? prev?.rating ?? 0,
          favoritedAt: r.favoritedAt ?? prev?.favoritedAt ?? null,
          ratedAt: r.ratedAt ?? prev?.ratedAt ?? null,
          updatedAt: now,
        };
        batch.set(ref, record, { merge: true });
      }
      await batch.commit();
    }
  }

  async setRecipeFavorite(uid: string, name: string, isFavorite: boolean, recipeObj?: Partial<Recipe>): Promise<{ isFavorite: boolean; rating: number }> {
    const rating = isFavorite ? 5 : 0;
    const now = new Date().toISOString();
    await this.upsertRecipes(uid, [{ ...(recipeObj || {}), name, isFavorite, rating, favoritedAt: isFavorite ? now : null }]);
    return { isFavorite, rating };
  }

  async setRecipeRating(uid: string, name: string, rating: number): Promise<{ isFavorite: boolean; rating: number }> {
    const clamped = Math.max(0, Math.min(5, Math.round(rating)));
    const isFavorite = clamped > 0;
    const now = new Date().toISOString();
    await this.upsertRecipes(uid, [{ name, isFavorite, rating: clamped, ratedAt: now, favoritedAt: isFavorite ? now : null }]);
    return { isFavorite, rating: clamped };
  }

  async deleteRecipes(uid: string, names: string[]): Promise<{ deletedCount: number; docIds: string[] }> {
    const nameSet = new Set(names);
    const existing = await this.listRecipes(uid);
    const docIds: string[] = [];
    const batch = this.db.batch();
    let deletedCount = 0;

    for (const rec of existing) {
      if (nameSet.has(rec.name)) {
        if (rec.docId && !docIds.includes(rec.docId)) docIds.push(rec.docId);
        batch.delete(this.recipesCol(uid).doc(rec.id));
        deletedCount++;
      }
    }
    if (deletedCount > 0) await batch.commit();

    const plan = await this.getActiveMealPlan(uid);
    if (plan?.recipes) {
      plan.recipes = plan.recipes.filter((r) => !nameSet.has(r.name));
      await this.saveActiveMealPlan(uid, plan);
    }

    const user = await this.ensureUser(uid);
    const deletedSet = new Set(user.deletedRecipes ?? []);
    for (const n of names) deletedSet.add(n);
    await this.userRef(uid).set({ deletedRecipes: Array.from(deletedSet), updatedAt: new Date().toISOString() }, { merge: true });

    return { deletedCount, docIds };
  }

  async getActiveMealPlan(uid: string): Promise<MealPlan | null> {
    const snap = await this.activePlanRef(uid).get();
    return snap.exists ? (snap.data() as MealPlan) : null;
  }

  async saveActiveMealPlan(uid: string, plan: MealPlan): Promise<MealPlan> {
    await this.activePlanRef(uid).set(plan);
    await this.userRef(uid).set({ updatedAt: new Date().toISOString() }, { merge: true });
    return plan;
  }

  async syncShoppingChecklist(uid: string, checkedItems: string[], customItems: CustomGroceryItem[]): Promise<string> {
    const now = new Date().toISOString();
    const existing = await this.getActiveMealPlan(uid);
    const next: MealPlan = existing
      ? { ...existing, checkedItems, customItems }
      : {
          recipes: [],
          approved: false,
          selectedTags: [],
          pantryIngredients: [],
          lockedIndices: [],
          generatedAt: now,
          executionResult: null,
          checkedItems,
          customItems,
        };
    await this.saveActiveMealPlan(uid, next);
    return now;
  }

  async buildExportArchive(uid: string): Promise<UserExportArchive> {
    const user = await this.ensureUser(uid);
    const recipes = await this.listRecipes(uid);
    const mealPlan = await this.getActiveMealPlan(uid);
    const recipeLibrary: Record<string, Recipe> = {};
    const recipeRatings: Record<string, RecipeRating> = {};

    for (const rec of recipes) {
      recipeLibrary[rec.name] = rec;
      if (rec.isFavorite || rec.rating > 0) {
        recipeRatings[rec.name] = {
          isFavorite: rec.isFavorite,
          rating: rec.rating,
          favoritedAt: rec.favoritedAt ?? null,
          ratedAt: rec.ratedAt ?? null,
        };
      }
    }

    const ai = user.aiConfig || defaultAiConfig();
    const hasCustom = Boolean(ai.encryptedApiKey);

    return {
      exportedAt: new Date().toISOString(),
      app: 'meal-planner',
      appVersion: config.appVersion,
      schemaVersion: config.schemaVersion,
      profile: {
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        photoUrl: user.photoUrl ?? null,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
        lastLoginAt: user.lastLoginAt,
        loginCount: user.loginCount,
      },
      aiSettings: {
        provider: ai.provider,
        modelTier: ai.modelTier,
        hasCustomApiKey: hasCustom,
        keyLast4: hasCustom ? ai.keyLast4 : null,
        updatedAt: ai.updatedAt ?? null,
      },
      data: {
        preferences: user.preferences || defaultPreferences(),
        mealPlan,
        recipeLibrary,
        recipeRatings,
        lastUpdated: user.updatedAt || new Date().toISOString(),
      },
    };
  }

  async deleteUserAccount(uid: string): Promise<{ userDeleted: boolean; deletedRecipes: number; docIds: string[] }> {
    const recipesSnap = await this.recipesCol(uid).get();
    const docIds: string[] = [];
    const batch = this.db.batch();

    for (const doc of recipesSnap.docs) {
      const rec = doc.data() as StoredRecipeRecord;
      if (rec.docId && !docIds.includes(rec.docId)) docIds.push(rec.docId);
      batch.delete(doc.ref);
    }

    const plansSnap = await this.userRef(uid).collection('mealPlans').get();
    for (const doc of plansSnap.docs) {
      batch.delete(doc.ref);
    }

    batch.delete(this.userRef(uid));
    await batch.commit();

    return { userDeleted: true, deletedRecipes: recipesSnap.size, docIds };
  }
}

let cachedStore: DataStore | null = null;

export function getDataStore(): DataStore {
  if (!cachedStore) {
    cachedStore = config.dataStore === 'firestore' ? new FirestoreDataStore() : new LocalDataStore();
  }
  return cachedStore;
}

export function setDataStoreForTesting(store: DataStore | null): void {
  cachedStore = store;
}
