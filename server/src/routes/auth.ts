import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { CodeChallengeMethod } from 'google-auth-library';
import { google } from 'googleapis';
import { defaultAiConfig, type AiModelTier, type AiProvider, type PublicAiConfig } from '@meal-planner/shared';
import { config } from '../config.js';
import { clearSessionCookie, setSessionCookie } from '../middleware/auth.js';
import { getDataStore } from '../services/dataStore.js';
import {
  createOAuthClient,
  generatePkcePair,
  migrateLegacyDriveDbIfNeeded,
} from '../services/googleWorkspace.js';
import { decryptText, isEncryptedToken, sealSession, unsealSession } from '../utils/crypto.js';

const OAUTH_STATE_COOKIE = 'meal_planner_oauth_pkce';

export async function resolveEffectiveAi(uid: string | null): Promise<{
  provider: AiProvider;
  modelTier: AiModelTier;
  apiKey: string;
  keyType: 'personal' | 'shared' | 'none';
  keyLast4: string | null;
  publicConfig: PublicAiConfig;
}> {
  const starterAvail = Boolean(config.geminiStarterApiKey);
  let stored = defaultAiConfig();

  if (uid) {
    const user = await getDataStore().getUser(uid);
    if (user?.aiConfig) {
      stored = { ...stored, ...user.aiConfig };
    }
  }

  if (stored.encryptedApiKey && isEncryptedToken(stored.encryptedApiKey)) {
    try {
      const decrypted = decryptText(stored.encryptedApiKey).trim();
      if (decrypted) {
        const last4 = stored.keyLast4 || (decrypted.length >= 4 ? decrypted.slice(-4) : decrypted);
        return {
          provider: stored.provider,
          modelTier: stored.modelTier,
          apiKey: decrypted,
          keyType: 'personal',
          keyLast4: last4,
          publicConfig: {
            provider: stored.provider,
            modelTier: stored.modelTier,
            hasCustomApiKey: true,
            keyLast4: last4,
            mode: 'hybrid_starter',
            starterKeyAvailable: starterAvail,
          },
        };
      }
    } catch (err) {
      console.warn(`Unable to decrypt BYOK key for uid=${uid}:`, err);
    }
  }

  return {
    provider: 'gemini',
    modelTier: stored.modelTier || 'fast',
    apiKey: config.geminiStarterApiKey,
    keyType: starterAvail ? 'shared' : 'none',
    keyLast4: null,
    publicConfig: {
      provider: 'gemini',
      modelTier: stored.modelTier || 'fast',
      hasCustomApiKey: false,
      keyLast4: null,
      mode: 'hybrid_starter',
      starterKeyAvailable: starterAvail,
    },
  };
}

export function createAuthRouter(): Router {
  const router = Router();

  const startGoogleAuth = (req: Request, res: Response) => {
    const redirectUri =
      config.googleRedirectUri || `${req.protocol}://${req.get('host')}/auth/callback`;
    const oauthClient = createOAuthClient(redirectUri);
    const state = crypto.randomBytes(16).toString('hex');
    const { codeVerifier, codeChallenge } = generatePkcePair();

    res.cookie(OAUTH_STATE_COOKIE, sealSession({ state, codeVerifier, redirectUri }), {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.appEnv !== 'local',
      path: '/',
      maxAge: 10 * 60 * 1000,
    });

    const authUrl = oauthClient.generateAuthUrl({
      access_type: 'offline',
      include_granted_scopes: true,
      prompt: 'consent',
      scope: config.googleOAuthScopes,
      state,
      code_challenge: codeChallenge,
      code_challenge_method: CodeChallengeMethod.S256,
    });

    res.redirect(authUrl);
  };

  router.get('/auth/login', startGoogleAuth);
  router.get('/api/auth/google', startGoogleAuth);

  router.get('/auth/callback', async (req: Request, res: Response) => {
    const code = String(req.query.code || '');
    const state = String(req.query.state || '');
    const error = String(req.query.error || '');

    if (error) {
      res.redirect(`/?error=oauth_denied`);
      return;
    }
    if (!code) {
      res.redirect(`/?error=oauth_missing_code`);
      return;
    }

    const pkceRaw = req.cookies?.[OAUTH_STATE_COOKIE];
    res.clearCookie(OAUTH_STATE_COOKIE, { path: '/' });
    const pkce = typeof pkceRaw === 'string'
      ? unsealSession<{ state: string; codeVerifier: string; redirectUri: string }>(pkceRaw)
      : null;

    if (!pkce || (state && pkce.state !== state)) {
      res.redirect(`/?error=oauth_failed`);
      return;
    }

    try {
      const oauthClient = createOAuthClient(pkce.redirectUri);
      const { tokens } = await oauthClient.getToken({
        code,
        codeVerifier: pkce.codeVerifier,
      });

      if (!tokens.access_token) {
        res.redirect(`/?error=oauth_failed`);
        return;
      }

      oauthClient.setCredentials(tokens);
      const oauth2 = google.oauth2({ version: 'v2', auth: oauthClient });
      const { data: userInfo } = await oauth2.userinfo.get();

      const email = userInfo.email || '';
      const uid = userInfo.id || email;
      const name = userInfo.name || email || 'Google User';
      const picture = userInfo.picture || null;

      const store = getDataStore();
      const { user } = await store.recordLogin({ uid, email, displayName: name, photoUrl: picture });

      const oauthTokens = {
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token ?? null,
        expiry_date: tokens.expiry_date ?? null,
        scope: tokens.scope,
      };

      // Phase 5B: Non-destructive first-login Drive -> Firestore migration bridge
      await migrateLegacyDriveDbIfNeeded(store, uid, oauthTokens);

      setSessionCookie(res, {
        uid,
        email,
        name: user.displayName || name,
        picture,
        oauthTokens,
      });

      res.redirect('/?logged_in=true');
    } catch (err) {
      console.error('OAuth callback error:', err);
      res.redirect('/?error=oauth_failed');
    }
  });

  router.get('/api/auth/me', async (req: Request, res: Response) => {
    const authenticated = Boolean(req.auth?.uid);
    const uid = req.auth?.uid ?? null;
    const ai = await resolveEffectiveAi(uid);
    let userPayload = null;

    if (authenticated && uid && req.auth) {
      const stored = await getDataStore().getUser(uid);
      userPayload = {
        uid,
        email: stored?.email || req.auth.email,
        name: stored?.displayName || req.auth.name,
        picture: stored?.photoUrl ?? req.auth.picture ?? null,
        driveMigratedAt: stored?.driveMigratedAt ?? null,
      };
    }

    res.json({
      authenticated,
      appEnv: config.appEnv,
      version: config.appVersion,
      schemaVersion: config.schemaVersion,
      devMockAuthEnabled: config.devMockAuth,
      privacyPolicyUrl: config.privacyPolicyUrl,
      termsUrl: config.termsUrl,
      user: userPayload,
      aiConfig: ai.publicConfig,
    });
  });

  router.post('/api/auth/logout', (_req: Request, res: Response) => {
    clearSessionCookie(res);
    res.json({ success: true });
  });

  router.get('/auth/logout', (_req: Request, res: Response) => {
    clearSessionCookie(res);
    res.redirect('/');
  });

  router.post('/api/auth/dev-login', async (_req: Request, res: Response) => {
    if (!config.devMockAuth) {
      res.status(404).json({ success: false, error: 'Not found.' });
      return;
    }

    const store = getDataStore();
    const { user } = await store.recordLogin({
      uid: 'dev-local-user',
      email: 'dev@localhost',
      displayName: 'Local Dev User',
      photoUrl: null,
    });

    setSessionCookie(res, {
      uid: user.uid,
      email: user.email,
      name: user.displayName,
      picture: null,
      oauthTokens: null,
      isDevMock: true,
    });

    res.json({
      success: true,
      authenticated: true,
      user: { uid: user.uid, email: user.email, name: user.displayName, picture: null },
    });
  });

  return router;
}
