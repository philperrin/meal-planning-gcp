import crypto from 'node:crypto';
import { google } from 'googleapis';
import { OAuth2Client } from 'google-auth-library';
import {
  AISLE_CATEGORIES,
  defaultPreferences,
  type ExecutionResult,
  type MealPlan,
  type Recipe,
  type UserPreferences,
} from '@meal-planner/shared';
import { config } from '../config.js';
import { consolidateShoppingList } from './shopping.js';
import type { DataStore, StoredRecipeRecord } from './dataStore.js';
import { HttpError } from './ai.js';

export interface OAuthTokens {
  access_token: string;
  refresh_token?: string | null;
  expiry_date?: number | null;
  scope?: string;
}

export function createOAuthClient(redirectUri?: string): OAuth2Client {
  return new OAuth2Client(
    config.googleClientId,
    config.googleClientSecret,
    redirectUri || config.googleRedirectUri || `${config.appOrigin}/auth/callback`
  );
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

export function buildAuthedClient(tokens: OAuthTokens): OAuth2Client {
  const client = createOAuthClient();
  client.setCredentials({
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token ?? undefined,
    expiry_date: tokens.expiry_date ?? undefined,
  });
  return client;
}

// ==============================================================================
// Time Parsing & Google Calendar Scheduling (1:1 Port of calendar_service.py)
// ==============================================================================

export function parseTimeStr(timeStr: string, defaultTuple: [number, number] = [17, 30]): [number, number] {
  if (!timeStr) return defaultTuple;
  const clean = timeStr.trim().toUpperCase();
  const isPm = clean.includes('PM');
  const isAm = clean.includes('AM');
  const numeric = clean.replace(/[AP]M/g, '').trim();
  const parts = numeric.split(':');

  const hours = Number.parseInt(parts[0] || '', 10);
  const minutes = parts.length >= 2 ? Number.parseInt(parts[1] || '0', 10) : 0;
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return defaultTuple;

  let h = hours;
  if (isPm && h < 12) h += 12;
  else if (isAm && h === 12) h = 0;
  return [h, minutes];
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatLocalDateTime(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:00`;
}

export async function scheduleApprovedMeals(params: {
  approvedMealsWithDates: Array<{ name: string; date: string }>;
  allRecipes: Recipe[];
  preferences: UserPreferences;
  tokens: OAuthTokens;
}): Promise<ExecutionResult> {
  const auth = buildAuthedClient(params.tokens);
  const calendar = google.calendar({ version: 'v3', auth });

  let calTimezone = 'America/Denver';
  try {
    const meta = await calendar.calendars.get({ calendarId: 'primary' });
    if (meta.data.timeZone) calTimezone = meta.data.timeZone;
  } catch {
    // default to America/Denver
  }

  const diners = params.preferences.dinersCount || 4;
  const [mealH, mealM] = parseTimeStr(params.preferences.defaultMealTime || '5:30pm', [17, 30]);
  const [grocH, grocM] = parseTimeStr(params.preferences.defaultGroceryTime || '10:00am', [10, 0]);

  const approvedMap = new Map(params.approvedMealsWithDates.map((m) => [m.name, m.date]));
  const selected: Array<{ recipe: Recipe; dateVal: string }> = [];
  for (const r of params.allRecipes) {
    const d = approvedMap.get(r.name);
    if (d) selected.push({ recipe: r, dateVal: d });
  }
  if (!selected.length) {
    throw new HttpError('Please approve at least one recipe.', 400);
  }

  let calendarEventsCreated = 0;
  for (const item of selected) {
    const { recipe, dateVal } = item;
    const [y, mo, da] = dateVal.split('-').map((p) => Number.parseInt(p, 10));
    const startDt = new Date(y, mo - 1, da, mealH, mealM, 0);
    const endDt = new Date(startDt.getTime() + 60 * 60 * 1000);

    const ingLines = (recipe.ingredients || []).map((i) => `- ${i.amount} ${i.unit} ${i.name}`.trim()).join('\n');
    const instLines = (recipe.instructions || []).map((step, idx) => `${idx + 1}. ${step}`).join('\n');
    const description =
      `Meal: ${recipe.name}\n\n${recipe.description || ''}\n\nDiners: ${diners}\n` +
      `Prep Time: ${recipe.prepTime || '15m'} | Cook Time: ${recipe.cookTime || '20m'}\n\n` +
      `Ingredients:\n${ingLines}\n\nInstructions:\n${instLines}`;

    await calendar.events.insert({
      calendarId: 'primary',
      requestBody: {
        summary: recipe.name,
        location: 'Home Kitchen',
        description,
        start: { dateTime: formatLocalDateTime(startDt), timeZone: calTimezone },
        end: { dateTime: formatLocalDateTime(endDt), timeZone: calTimezone },
      },
    });
    calendarEventsCreated++;
  }

  const rawRecipes = selected.map((s) => s.recipe);
  const consolidatedList = consolidateShoppingList(rawRecipes);
  const earliestDate = [...selected.map((s) => s.dateVal)].sort()[0] || new Date().toISOString().slice(0, 10);

  const now = new Date();
  const grocStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), grocH, grocM, 0);
  if (grocStart <= now) {
    grocStart.setDate(grocStart.getDate() + 1);
  }
  const grocEnd = new Date(grocStart.getTime() + 60 * 60 * 1000);

  const lines = [
    'Weekly Meal Plan Grocery Shopping List',
    `Start Date: ${earliestDate}`,
    `Diners: ${diners}`,
    `Recipes: ${rawRecipes.map((r) => r.name).join(', ')}`,
    '',
    '===============================',
    'ITEMS BY STORE SECTION',
    '===============================',
  ];

  for (const cat of AISLE_CATEGORIES) {
    const items = consolidatedList.filter((i) => i.category === cat);
    if (items.length) {
      lines.push('', cat);
      for (const itm of items) {
        const amtStr = itm.amounts.map((a) => `${a.amount} ${a.unit}`.trim()).join(', ');
        const cap = itm.name.charAt(0).toUpperCase() + itm.name.slice(1);
        lines.push(`• ${cap}: ${amtStr}`);
      }
    }
  }

  let groceriesEventCreated = false;
  try {
    await calendar.events.insert({
      calendarId: 'primary',
      requestBody: {
        summary: '🛒 Groceries',
        location: 'Grocery Store',
        description: lines.join('\n'),
        start: { dateTime: formatLocalDateTime(grocStart), timeZone: calTimezone },
        end: { dateTime: formatLocalDateTime(grocEnd), timeZone: calTimezone },
      },
    });
    groceriesEventCreated = true;
  } catch (err) {
    console.warn('Could not create Groceries calendar event:', err);
  }

  return { calendarEventsCreated, groceriesEventCreated, shoppingList: consolidatedList };
}

// ==============================================================================
// Google Drive & Docs Helpers
// ==============================================================================

async function getOrCreateFolder(drive: ReturnType<typeof google.drive>, folderName: string): Promise<string> {
  const res = await drive.files.list({
    q: `mimeType = 'application/vnd.google-apps.folder' and name = '${folderName.replace(/'/g, "\\'")}' and trashed = false`,
    spaces: 'drive',
    fields: 'files(id, name)',
  });
  if (res.data.files?.[0]?.id) return res.data.files[0].id;

  const created = await drive.files.create({
    requestBody: { name: folderName, mimeType: 'application/vnd.google-apps.folder' },
    fields: 'id',
  });
  return created.data.id!;
}

export async function createRecipeGoogleDoc(params: {
  recipeName: string;
  recipe: Recipe;
  dinersCount: number;
  tokens: OAuthTokens;
}): Promise<{ success: true; docUrl: string; docId: string }> {
  const auth = buildAuthedClient(params.tokens);
  const docs = google.docs({ version: 'v1', auth });
  const drive = google.drive({ version: 'v3', auth });

  if (params.recipe.docId && params.recipe.docUrl) {
    try {
      const existing = await drive.files.get({ fileId: params.recipe.docId, fields: 'id, trashed' });
      if (existing.data.id && !existing.data.trashed) {
        return { success: true, docUrl: params.recipe.docUrl, docId: params.recipe.docId };
      }
    } catch {
      // recreate if missing
    }
  }

  const datePrefix = (params.recipe.lastScheduledDate || new Date().toISOString().slice(0, 10)).replace(/-/g, '');
  const title = `${datePrefix} - ${params.recipeName}`;
  const createdDoc = await docs.documents.create({ requestBody: { title } });
  const newDocId = createdDoc.data.documentId!;

  const lines = [
    params.recipeName,
    params.recipe.description || '',
    `Prep Time: ${params.recipe.prepTime || '15m'} | Cook Time: ${params.recipe.cookTime || '20m'}`,
    `Diners Scaled For: ${params.recipe.originalDiners || params.dinersCount}`,
    '',
    'Ingredients',
    ...(params.recipe.ingredients || []).map((i) => `• ${i.amount} ${i.unit} ${i.name}`.replace(/\s+/g, ' ').trim()),
    '',
    'Instructions',
    ...(params.recipe.instructions || []).map((step, idx) => `${idx + 1}. ${step}`),
  ];

  await docs.documents.batchUpdate({
    documentId: newDocId,
    requestBody: {
      requests: [{ insertText: { location: { index: 1 }, text: `${lines.join('\n')}\n` } }],
    },
  });

  const folderId = await getOrCreateFolder(drive, config.parentRecipesFolderName);
  await drive.files.update({
    fileId: newDocId,
    addParents: folderId,
    removeParents: 'root',
    fields: 'id, parents',
  });

  return {
    success: true,
    docId: newDocId,
    docUrl: `https://docs.google.com/document/d/${newDocId}/edit`,
  };
}

export async function trashDriveFile(fileId: string, tokens: OAuthTokens): Promise<boolean> {
  if (!fileId) return false;
  try {
    const auth = buildAuthedClient(tokens);
    const drive = google.drive({ version: 'v3', auth });
    await drive.files.update({ fileId, requestBody: { trashed: true } });
    return true;
  } catch (err) {
    console.warn(`Could not trash Drive file ${fileId}:`, err);
    return false;
  }
}

// ==============================================================================
// Phase 5B: Idempotent, Non-Destructive Drive -> Firestore Migration Bridge
// ==============================================================================

export interface LegacyDriveDbPayload {
  preferences?: Partial<UserPreferences> & { restrictions?: string };
  mealPlan?: MealPlan | null;
  recipeLibrary?: Record<string, Partial<Recipe>> | Array<Partial<Recipe>>;
  recipeRatings?: Record<string, { isFavorite?: boolean; rating?: number; favoritedAt?: string; ratedAt?: string }>;
  deletedRecipes?: string[];
}

export interface MigrationResult {
  migrated: boolean;
  alreadyMigrated: boolean;
  importedRecipes: number;
  importedMealPlan: boolean;
  backupFileId: string | null;
}

/**
 * Imports a legacy `Automated_Meal_Planner_DB.json` payload into Firestore subcollections.
 * Pure & testable (separated from Drive network download).
 */
export async function importLegacyDrivePayloadIntoStore(
  store: DataStore,
  uid: string,
  legacyDb: LegacyDriveDbPayload,
  backupFileId: string | null
): Promise<MigrationResult> {
  const user = await store.ensureUser(uid);
  if (user.driveMigratedAt) {
    return {
      migrated: false,
      alreadyMigrated: true,
      importedRecipes: 0,
      importedMealPlan: false,
      backupFileId: user.driveBackupFileId ?? null,
    };
  }

  // 1. Migrate preferences
  const rawPrefs = legacyDb.preferences || {};
  const mergedPrefs: UserPreferences = {
    ...defaultPreferences(),
    ...rawPrefs,
    dietaryPreferences: rawPrefs.dietaryPreferences || rawPrefs.restrictions || '',
    dinersCount: Number(rawPrefs.dinersCount || 4),
    cuisinePreferences: rawPrefs.cuisinePreferences && typeof rawPrefs.cuisinePreferences === 'object'
      ? rawPrefs.cuisinePreferences
      : {},
    pantryIngredients: Array.isArray(rawPrefs.pantryIngredients) ? rawPrefs.pantryIngredients : [],
  };
  await store.updatePreferences(uid, mergedPrefs);

  // 2. Migrate recipeLibrary + recipeRatings (skipping deliberately deleted tombstones)
  const deletedSet = new Set(Array.isArray(legacyDb.deletedRecipes) ? legacyDb.deletedRecipes : []);
  const ratingsMap = legacyDb.recipeRatings && typeof legacyDb.recipeRatings === 'object' ? legacyDb.recipeRatings : {};
  const libMap = new Map<string, Partial<StoredRecipeRecord> & { name: string }>();

  if (Array.isArray(legacyDb.recipeLibrary)) {
    for (const item of legacyDb.recipeLibrary) {
      if (item?.name && !deletedSet.has(item.name)) {
        libMap.set(item.name, { ...item, name: item.name });
      }
    }
  } else if (legacyDb.recipeLibrary && typeof legacyDb.recipeLibrary === 'object') {
    for (const [keyName, item] of Object.entries(legacyDb.recipeLibrary)) {
      const name = item?.name || keyName;
      if (name && !deletedSet.has(name)) {
        libMap.set(name, { ...item, name });
      }
    }
  }

  // Merge ratings onto imported recipes (and ingest rated-only entries)
  for (const [rName, rInfo] of Object.entries(ratingsMap)) {
    if (!rName || deletedSet.has(rName)) continue;
    const isFavorite = Boolean(rInfo?.isFavorite || (rInfo?.rating ?? 0) > 0);
    const rating = rInfo?.rating ?? (isFavorite ? 5 : 0);
    const existing = libMap.get(rName) ?? { name: rName, description: 'Favorite family recipe.' };
    libMap.set(rName, {
      ...existing,
      isFavorite,
      rating,
      favoritedAt: rInfo?.favoritedAt ?? null,
      ratedAt: rInfo?.ratedAt ?? null,
    });
  }

  const toImport = Array.from(libMap.values());
  if (toImport.length > 0) {
    await store.upsertRecipes(uid, toImport);
  }

  // 3. Migrate active meal plan
  let importedMealPlan = false;
  if (legacyDb.mealPlan && Array.isArray(legacyDb.mealPlan.recipes) && legacyDb.mealPlan.recipes.length > 0) {
    await store.saveActiveMealPlan(uid, legacyDb.mealPlan);
    importedMealPlan = true;
  }

  // 4. Stamp driveMigratedAt (NEVER modifies or deletes the user's original Drive file!)
  await store.markDriveMigrated(uid, backupFileId);

  return {
    migrated: true,
    alreadyMigrated: false,
    importedRecipes: toImport.length,
    importedMealPlan,
    backupFileId,
  };
}

/**
 * Checks Google Drive once on first login after Phase 5 cutover.
 * Non-destructive: retains Automated_Meal_Planner_DB.json in Drive as archival backup.
 */
export async function migrateLegacyDriveDbIfNeeded(
  store: DataStore,
  uid: string,
  tokens: OAuthTokens | null
): Promise<MigrationResult> {
  const user = await store.ensureUser(uid);
  if (user.driveMigratedAt) {
    return {
      migrated: false,
      alreadyMigrated: true,
      importedRecipes: 0,
      importedMealPlan: false,
      backupFileId: user.driveBackupFileId ?? null,
    };
  }
  if (!tokens) {
    return { migrated: false, alreadyMigrated: false, importedRecipes: 0, importedMealPlan: false, backupFileId: null };
  }

  try {
    const auth = buildAuthedClient(tokens);
    const drive = google.drive({ version: 'v3', auth });
    const list = await drive.files.list({
      q: `name = '${config.legacyDriveDbFilename}' and trashed = false`,
      spaces: 'drive',
      orderBy: 'modifiedTime desc',
      fields: 'files(id, name)',
    });
    const fileId = list.data.files?.[0]?.id ?? null;
    if (!fileId) {
      await store.markDriveMigrated(uid, null);
      return { migrated: false, alreadyMigrated: false, importedRecipes: 0, importedMealPlan: false, backupFileId: null };
    }

    const media = await drive.files.get({ fileId, alt: 'media' }, { responseType: 'text' });
    const parsed = typeof media.data === 'string'
      ? (JSON.parse(media.data) as LegacyDriveDbPayload)
      : (media.data as LegacyDriveDbPayload);

    return await importLegacyDrivePayloadIntoStore(store, uid, parsed || {}, fileId);
  } catch (err) {
    console.warn(`Non-blocking Drive migration warning for uid=${uid}:`, err);
    return { migrated: false, alreadyMigrated: false, importedRecipes: 0, importedMealPlan: false, backupFileId: null };
  }
}
