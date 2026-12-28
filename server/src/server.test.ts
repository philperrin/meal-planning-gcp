import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { decryptText, encryptText, isEncryptedToken } from './utils/crypto.js';
import { categorizeIngredient, consolidateShoppingList } from './services/shopping.js';
import { getModelsForProvider, parseJsonFromModelOutput } from './services/ai.js';
import { parseTimeStr, importLegacyDrivePayloadIntoStore } from './services/googleWorkspace.js';
import { SlidingWindowRateLimiter } from './utils/rateLimit.js';
import { LocalDataStore } from './services/dataStore.js';

const STATIC_TEST_KEY = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';
const STATIC_TEST_IV = Buffer.from('0102030405060708090a0b0c', 'hex');
// Generated verbatim by Python core/crypto.py (Phase 1–4):
const PYTHON_ENCRYPTED_VECTOR = 'v1:AQIDBAUGBwgJCgsM:OLbHQek0PMnhUpERfpf6Zg==:Fxph1sV13C6B1c2kD5twYA==';

test('AES-256-GCM cross-runtime parity with Python core/crypto.py', () => {
  // 1. Node decrypts ciphertext produced by Python Phase 2
  assert.equal(decryptText(PYTHON_ENCRYPTED_VECTOR, STATIC_TEST_KEY), 'mhdv-byok-vector');

  // 2. Node encrypts with same key + IV and produces exact byte-for-byte identical wire token
  const nodeProduced = encryptText('mhdv-byok-vector', STATIC_TEST_KEY, STATIC_TEST_IV);
  assert.equal(nodeProduced, PYTHON_ENCRYPTED_VECTOR);
  assert.equal(isEncryptedToken(nodeProduced), true);

  // 3. Random IV roundtrip & tamper rejection
  const rt = encryptText('sk-ant-api03-test-key', STATIC_TEST_KEY);
  assert.equal(decryptText(rt, STATIC_TEST_KEY), 'sk-ant-api03-test-key');
  assert.throws(() => decryptText(rt, 'ff'.repeat(32)));
});

test('5-aisle shopping categorization & unit consolidation', () => {
  assert.equal(categorizeIngredient('yellow onion'), '🥬 Produce');
  assert.equal(categorizeIngredient('red bell pepper'), '🥬 Produce');
  assert.equal(categorizeIngredient('black pepper'), '🧂 Spices & Baking');
  assert.equal(categorizeIngredient('chicken thighs'), '🥩 Meat & Seafood');
  assert.equal(categorizeIngredient('parmesan cheese'), '🧀 Dairy & Refrigerated');
  assert.equal(categorizeIngredient('olive oil'), '🥫 Pantry & Canned');

  const list = consolidateShoppingList([
    {
      name: 'Meal 1',
      description: '',
      prepTime: '10m',
      cookTime: '20m',
      ingredients: [
        { name: 'Garlic', amount: 2, unit: 'cloves' },
        { name: 'Olive oil', amount: 1.5, unit: 'tbsp' },
      ],
      instructions: [],
      docUrl: '',
      docId: '',
      originalDiners: 4,
    },
    {
      name: 'Meal 2',
      description: '',
      prepTime: '10m',
      cookTime: '20m',
      ingredients: [
        { name: 'garlic', amount: 3, unit: 'cloves' },
        { name: 'olive oil', amount: 1, unit: 'tbsp' },
      ],
      instructions: [],
      docUrl: '',
      docId: '',
      originalDiners: 4,
    },
  ]);

  const garlic = list.find((i) => i.name === 'garlic');
  const oil = list.find((i) => i.name === 'olive oil');
  assert.deepEqual(garlic?.amounts, [{ amount: 5, unit: 'cloves' }]);
  assert.deepEqual(oil?.amounts, [{ amount: 2.5, unit: 'tbsp' }]);
});

test('parseTimeStr handles AM/PM and 24-hour formats', () => {
  assert.deepEqual(parseTimeStr('5:30pm'), [17, 30]);
  assert.deepEqual(parseTimeStr('10:00am'), [10, 0]);
  assert.deepEqual(parseTimeStr('12:15am'), [0, 15]);
  assert.deepEqual(parseTimeStr('12:30pm'), [12, 30]);
  assert.deepEqual(parseTimeStr('18:45'), [18, 45]);
});

test('AI JSON fence stripping & provider model tier mapping', () => {
  const fenced = '```json\n{"recipes":[{"name":"Tacos"}]}\n```';
  const parsed = parseJsonFromModelOutput<{ recipes: Array<{ name: string }> }>(fenced);
  assert.equal(parsed.recipes[0].name, 'Tacos');

  assert.ok(getModelsForProvider('gemini', 'fast').length >= 1);
  assert.ok(getModelsForProvider('openai', 'quality').length >= 1);
  assert.ok(getModelsForProvider('anthropic', 'quality').length >= 1);
});

test('Starter AI rate limiter enforces window limit cleanly', () => {
  const limiter = new SlidingWindowRateLimiter();
  assert.equal(limiter.checkAndRecord('guest:1', 2, 3600, 1000).allowed, true);
  assert.equal(limiter.checkAndRecord('guest:1', 2, 3600, 2000).allowed, true);
  assert.equal(limiter.checkAndRecord('guest:1', 2, 3600, 3000).allowed, false);
  // After window expires, allowed again
  assert.equal(limiter.checkAndRecord('guest:1', 2, 3600, 3602000).allowed, true);
});

test('Phase 5B Drive-to-Firestore migration bridge is idempotent, respects tombstones, and preserves backup ID', async () => {
  const tmpFile = path.join(os.tmpdir(), `mp-migration-test-${Date.now()}.json`);
  try {
    const store = new LocalDataStore(tmpFile);
    await store.recordLogin({ uid: 'uid-mig-1', email: 'chef@example.com', displayName: 'Chef' });

    const legacyPayload = {
      preferences: {
        allergies: 'peanuts',
        restrictions: 'low sodium',
        dinersCount: 5,
      },
      recipeLibrary: {
        'Lemon Chicken': {
          name: 'Lemon Chicken',
          description: 'Bright roasted chicken',
          prepTime: '15m',
          cookTime: '35m',
          ingredients: [{ name: 'chicken', amount: 2, unit: 'lbs' }],
          instructions: ['Roast at 400F'],
          docId: 'doc-123',
        },
        'Deleted Soup': {
          name: 'Deleted Soup',
          description: 'Should not be resurrected',
        },
      },
      recipeRatings: {
        'Lemon Chicken': { isFavorite: true, rating: 5 },
        'Deleted Soup': { isFavorite: true, rating: 5 },
      },
      deletedRecipes: ['Deleted Soup'],
      mealPlan: {
        recipes: [
          {
            name: 'Lemon Chicken',
            description: 'Bright roasted chicken',
            prepTime: '15m',
            cookTime: '35m',
            ingredients: [{ name: 'chicken', amount: 2, unit: 'lbs' }],
            instructions: ['Roast at 400F'],
            docUrl: '',
            docId: 'doc-123',
            originalDiners: 5,
          },
        ],
        approved: false,
        selectedTags: ['quick'],
        pantryIngredients: ['lemon'],
        lockedIndices: [],
        generatedAt: '2026-12-20T00:00:00Z',
        executionResult: null,
      },
    };

    const first = await importLegacyDrivePayloadIntoStore(store, 'uid-mig-1', legacyPayload, 'drive-file-xyz');
    assert.equal(first.migrated, true);
    assert.equal(first.importedRecipes, 1);
    assert.equal(first.importedMealPlan, true);
    assert.equal(first.backupFileId, 'drive-file-xyz');

    const user = await store.getUser('uid-mig-1');
    assert.equal(user?.preferences.dietaryPreferences, 'low sodium');
    assert.equal(user?.preferences.dinersCount, 5);
    assert.equal(user?.driveBackupFileId, 'drive-file-xyz');
    assert.ok(user?.driveMigratedAt);

    const recipes = await store.listRecipes('uid-mig-1');
    assert.equal(recipes.length, 1);
    assert.equal(recipes[0].name, 'Lemon Chicken');
    assert.equal(recipes[0].isFavorite, true);

    // Second invocation is strictly idempotent
    const second = await importLegacyDrivePayloadIntoStore(store, 'uid-mig-1', legacyPayload, 'drive-file-xyz');
    assert.equal(second.migrated, false);
    assert.equal(second.alreadyMigrated, true);
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
});

test('LocalDataStore export strips encrypted keys and deleteUserAccount purges all user data', async () => {
  const tmpFile = path.join(os.tmpdir(), `mp-store-test-${Date.now()}.json`);
  try {
    const store = new LocalDataStore(tmpFile);
    await store.recordLogin({ uid: 'uid-del-1', email: 'del@example.com', displayName: 'Delete Me' });
    const enc = encryptText('sk-openai-secret-1111', STATIC_TEST_KEY);
    await store.updateAiConfig('uid-del-1', {
      provider: 'openai',
      modelTier: 'quality',
      encryptedApiKey: enc,
      keyLast4: '1111',
      updatedAt: new Date().toISOString(),
    });
    await store.upsertRecipes('uid-del-1', [{ name: 'Chili', docId: 'doc-chili' }]);

    const archive = await store.buildExportArchive('uid-del-1');
    const serialized = JSON.stringify(archive);
    assert.equal(serialized.includes('sk-openai-secret-1111'), false);
    assert.equal(serialized.includes('encryptedApiKey'), false);
    assert.equal(archive.aiSettings.provider, 'openai');
    assert.equal(archive.aiSettings.keyLast4, '1111');
    assert.ok(archive.data.recipeLibrary['Chili']);

    const del = await store.deleteUserAccount('uid-del-1');
    assert.equal(del.userDeleted, true);
    assert.equal(del.deletedRecipes, 1);
    assert.deepEqual(del.docIds, ['doc-chili']);
    assert.equal(await store.getUser('uid-del-1'), null);
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
});
