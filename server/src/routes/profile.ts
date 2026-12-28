import { Router, type Request, type Response } from 'express';
import {
  DeleteAccountSchema,
  SaveAiKeySchema,
  TestAiKeySchema,
  UpdateProfileSchema,
} from '@meal-planner/shared';
import { clearSessionCookie, requireAuth, setSessionCookie } from '../middleware/auth.js';
import { getDataStore } from '../services/dataStore.js';
import { HttpError, testAiApiKey } from '../services/ai.js';
import { trashDriveFile } from '../services/googleWorkspace.js';
import { encryptText } from '../utils/crypto.js';
import { resolveEffectiveAi } from './auth.js';

export function createProfileRouter(): Router {
  const router = Router();

  router.get('/api/profile', requireAuth, async (req: Request, res: Response) => {
    const uid = req.auth!.uid;
    const user = await getDataStore().ensureUser(uid, {
      email: req.auth!.email,
      displayName: req.auth!.name,
      photoUrl: req.auth!.picture,
    });
    const ai = await resolveEffectiveAi(uid);

    res.json({
      success: true,
      profile: {
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        photoUrl: user.photoUrl ?? null,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
        lastLoginAt: user.lastLoginAt,
        loginCount: user.loginCount ?? 1,
        driveMigratedAt: user.driveMigratedAt ?? null,
      },
      aiConfig: ai.publicConfig,
    });
  });

  router.patch('/api/profile', requireAuth, async (req: Request, res: Response) => {
    const parsed = UpdateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(parsed.error.issues[0]?.message || 'Invalid profile update.', 400);
    }
    const uid = req.auth!.uid;
    const updated = await getDataStore().updateProfile(uid, parsed.data.displayName);

    setSessionCookie(res, { ...req.auth!, name: updated.displayName });

    res.json({
      success: true,
      profile: {
        uid: updated.uid,
        email: updated.email,
        displayName: updated.displayName,
        photoUrl: updated.photoUrl ?? null,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
        lastLoginAt: updated.lastLoginAt,
        loginCount: updated.loginCount ?? 1,
      },
    });
  });

  router.put('/api/profile/ai-key', requireAuth, async (req: Request, res: Response) => {
    const parsed = SaveAiKeySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(parsed.error.issues[0]?.message || 'Invalid AI configuration.', 400);
    }

    const uid = req.auth!.uid;
    const { provider, modelTier } = parsed.data;
    const rawKey = (parsed.data.apiKey || '').trim();
    const store = getDataStore();
    const user = await store.ensureUser(uid, { email: req.auth!.email, displayName: req.auth!.name });
    const existing = user.aiConfig;
    const now = new Date().toISOString();

    if (rawKey) {
      const encryptedApiKey = encryptText(rawKey);
      const keyLast4 = rawKey.length >= 4 ? rawKey.slice(-4) : rawKey;
      await store.updateAiConfig(uid, {
        provider,
        modelTier,
        encryptedApiKey,
        keyLast4,
        updatedAt: now,
      });
    } else if (existing?.provider === provider && existing.encryptedApiKey) {
      await store.updateAiConfig(uid, {
        ...existing,
        modelTier,
        updatedAt: now,
      });
    } else if (provider === 'gemini' && !existing?.encryptedApiKey) {
      await store.updateAiConfig(uid, {
        provider: 'gemini',
        modelTier,
        encryptedApiKey: null,
        keyLast4: null,
        updatedAt: now,
      });
    } else {
      throw new HttpError(`Please enter your ${provider} API key when switching providers.`, 400);
    }

    const ai = await resolveEffectiveAi(uid);
    res.json({ success: true, aiConfig: ai.publicConfig });
  });

  router.post('/api/profile/ai-key/test', requireAuth, async (req: Request, res: Response) => {
    const parsed = TestAiKeySchema.safeParse(req.body || {});
    if (!parsed.success) {
      throw new HttpError(parsed.error.issues[0]?.message || 'Invalid test request.', 400);
    }

    const uid = req.auth!.uid;
    const candidateKey = (parsed.data.apiKey || '').trim();

    if (candidateKey) {
      const result = await testAiApiKey({
        provider: parsed.data.provider || 'gemini',
        modelTier: parsed.data.modelTier || 'fast',
        apiKey: candidateKey,
      });
      res.json({ success: true, ...result });
      return;
    }

    const eff = await resolveEffectiveAi(uid);
    if (eff.keyType !== 'personal' || !eff.apiKey) {
      throw new HttpError('No personal API key is saved yet. Paste an API key to test it.', 400);
    }

    const result = await testAiApiKey({
      provider: parsed.data.provider || eff.provider,
      modelTier: parsed.data.modelTier || eff.modelTier,
      apiKey: eff.apiKey,
    });
    res.json({ success: true, ...result });
  });

  router.delete('/api/profile/ai-key', requireAuth, async (req: Request, res: Response) => {
    const uid = req.auth!.uid;
    await getDataStore().clearAiKey(uid);
    const ai = await resolveEffectiveAi(uid);
    res.json({ success: true, aiConfig: ai.publicConfig });
  });

  router.get('/api/account/export', requireAuth, async (req: Request, res: Response) => {
    const uid = req.auth!.uid;
    const archive = await getDataStore().buildExportArchive(uid);
    const today = new Date().toISOString().slice(0, 10);

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="meal-planner-export-${today}.json"`);
    res.send(JSON.stringify(archive, null, 2));
  });

  router.delete('/api/account', requireAuth, async (req: Request, res: Response) => {
    const parsed = DeleteAccountSchema.safeParse(req.body || {});
    if (!parsed.success) {
      throw new HttpError(parsed.error.issues[0]?.message || 'Type DELETE to confirm account deletion.', 400);
    }

    const uid = req.auth!.uid;
    const result = await getDataStore().deleteUserAccount(uid);

    let trashedDocCount = 0;
    if (parsed.data.deleteDriveDocs && req.auth!.oauthTokens?.access_token) {
      for (const docId of result.docIds) {
        if (await trashDriveFile(docId, req.auth!.oauthTokens)) {
          trashedDocCount++;
        }
      }
    }

    clearSessionCookie(res);
    res.json({
      success: true,
      deleted: true,
      userRecordDeleted: result.userDeleted,
      deletedRecipes: result.deletedRecipes,
      trashedDocCount,
    });
  });

  return router;
}
