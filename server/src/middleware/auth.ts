import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';
import { sealSession, unsealSession } from '../utils/crypto.js';
import { buildAuthedClient, type OAuthTokens } from '../services/googleWorkspace.js';

export interface SessionPayload {
  uid: string;
  email: string;
  name: string;
  picture?: string | null;
  oauthTokens?: OAuthTokens | null;
  isDevMock?: boolean;
}

declare global {
  namespace Express {
    interface Request {
      auth?: SessionPayload | null;
    }
  }
}

export function setSessionCookie(res: Response, payload: SessionPayload): void {
  const sealed = sealSession(payload);
  res.cookie(config.sessionCookieName, sealed, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.appEnv !== 'local',
    path: '/',
    maxAge: 1000 * 60 * 60 * 24 * 14, // 14 days
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(config.sessionCookieName, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.appEnv !== 'local',
    path: '/',
  });
}

export async function attachAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const raw = req.cookies?.[config.sessionCookieName];
  if (!raw || typeof raw !== 'string') {
    req.auth = null;
    next();
    return;
  }

  const parsed = unsealSession<SessionPayload>(raw);
  if (!parsed || !parsed.uid) {
    clearSessionCookie(res);
    req.auth = null;
    next();
    return;
  }

  if (parsed.isDevMock && !config.devMockAuth) {
    clearSessionCookie(res);
    req.auth = null;
    next();
    return;
  }

  // Refresh expired Google OAuth access token transparently
  if (
    parsed.oauthTokens?.expiry_date &&
    parsed.oauthTokens.expiry_date < Date.now() + 60_000 &&
    parsed.oauthTokens.refresh_token
  ) {
    try {
      const client = buildAuthedClient(parsed.oauthTokens);
      const { credentials } = await client.refreshAccessToken();
      if (credentials.access_token) {
        parsed.oauthTokens = {
          access_token: credentials.access_token,
          refresh_token: credentials.refresh_token || parsed.oauthTokens.refresh_token,
          expiry_date: credentials.expiry_date ?? parsed.oauthTokens.expiry_date,
          scope: credentials.scope || parsed.oauthTokens.scope,
        };
        setSessionCookie(res, parsed);
      }
    } catch {
      clearSessionCookie(res);
      req.auth = null;
      next();
      return;
    }
  }

  req.auth = parsed;
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.auth?.uid) {
    res.status(401).json({ success: false, error: 'Please sign in with Google to access this service.' });
    return;
  }
  next();
}

export function requireGoogleAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.auth?.uid || !req.auth.oauthTokens?.access_token) {
    res.status(401).json({ success: false, error: 'Please sign in with Google to use Calendar or Drive features.' });
    return;
  }
  next();
}
