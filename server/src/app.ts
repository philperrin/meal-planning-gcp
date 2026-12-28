import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config.js';
import { attachAuth } from './middleware/auth.js';
import { createAuthRouter } from './routes/auth.js';
import { createProfileRouter } from './routes/profile.js';
import { createDomainRouter } from './routes/domain.js';
import { HttpError } from './services/ai.js';
import { RateLimitError } from './utils/rateLimit.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLIENT_DIST = path.resolve(__dirname, '..', '..', 'client', 'dist');

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    })
  );

  app.use(
    cors({
      origin: config.appEnv === 'local' ? true : config.appOrigin,
      credentials: true,
    })
  );

  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
  app.use(attachAuth);

  // Health Check (Unauthenticated Cloud Run probe)
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      appEnv: config.appEnv,
      version: config.appVersion,
      schemaVersion: config.schemaVersion,
    });
  });

  // Mount Routers
  app.use(createAuthRouter());
  app.use(createProfileRouter());
  app.use(createDomainRouter());

  // Serve compiled React SPA in Dev/Prod (or whenever client/dist exists)
  if (fs.existsSync(CLIENT_DIST)) {
    app.use(express.static(CLIENT_DIST));
    app.get(/^\/(?!api\/|auth\/).*/, (_req: Request, res: Response) => {
      res.sendFile(path.join(CLIENT_DIST, 'index.html'));
    });
  }

  // Centralized Error Handler (never leaks raw stack traces or internal errors to clients)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.statusCode).json({ success: false, error: err.message });
      return;
    }
    if (err instanceof RateLimitError) {
      res.status(429).json({ success: false, error: err.message });
      return;
    }
    console.error('Unhandled API error:', err);
    res.status(500).json({ success: false, error: 'An unexpected server error occurred.' });
  });

  return app;
}
