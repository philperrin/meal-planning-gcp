import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');

export type AppEnv = 'local' | 'dev' | 'production';

function resolveAppEnv(): AppEnv {
  const raw = (process.env.APP_ENV || '').trim().toLowerCase();
  if (raw === 'local' || raw === 'dev' || raw === 'production') {
    return raw;
  }
  return process.env.NODE_ENV === 'production' ? 'production' : 'local';
}

const appEnv = resolveAppEnv();

export const config = {
  appEnv,
  nodeEnv: process.env.NODE_ENV || (appEnv === 'local' ? 'development' : 'production'),
  appVersion: process.env.APP_VERSION || '2026.2.001',
  schemaVersion: Number(process.env.SCHEMA_VERSION || 2),
  port: Number(process.env.PORT || 8080),
  appOrigin: (process.env.APP_ORIGIN || (appEnv === 'local' ? 'http://localhost:5173' : 'https://mealplanner.milehighdataviz.com')).trim(),
  gcpProjectId: (process.env.GCP_PROJECT_ID || process.env.PROJECT_ID || 'meal-planning-app-507921').trim(),

  // Data Store
  dataStore: (process.env.DATA_STORE || (appEnv === 'local' ? 'local' : 'firestore')).trim().toLowerCase() as 'local' | 'firestore',
  firestoreUsersCollection: (process.env.FIRESTORE_USERS_COLLECTION || (appEnv === 'dev' ? 'dev_users' : 'users')).trim(),
  localDbPath: process.env.LOCAL_DATA_PATH || path.join(ROOT_DIR, 'data', 'local-firestore-db.json'),

  // Secrets (mounted from Secret Manager in dev/prod)
  sessionSecret: (process.env.SESSION_SECRET || process.env.SECRET_KEY || 'dev-secret-key-change-in-prod-meal-planner').trim(),
  encryptionKey: (process.env.ENCRYPTION_KEY || '').trim(),
  sessionCookieName: 'meal_planner_session',

  // OAuth 2.0 (preserves existing verified client & /auth/callback redirect URI)
  googleClientId: (process.env.GOOGLE_CLIENT_ID || '').trim(),
  googleClientSecret: (process.env.GOOGLE_CLIENT_SECRET || '').trim(),
  googleRedirectUri: (process.env.GOOGLE_REDIRECT_URI || '').trim(),
  googleOAuthScopes: [
    'openid',
    'https://www.googleapis.com/auth/userinfo.email',
    'https://www.googleapis.com/auth/userinfo.profile',
    'https://www.googleapis.com/auth/calendar',
    'https://www.googleapis.com/auth/drive.file',
  ],

  // Local-only mock auth (strictly ignored when APP_ENV !== 'local' or NODE_ENV === 'production')
  devMockAuth:
    (process.env.DEV_MOCK_AUTH || '').trim().toLowerCase() === 'true' &&
    appEnv === 'local' &&
    process.env.NODE_ENV !== 'production',

  // Multi-Provider AI
  geminiStarterApiKey: (process.env.GEMINI_API_KEY || '').trim(),
  geminiFastModels: [
    (process.env.GEMINI_FAST_MODEL || process.env.GEMINI_PRIMARY_MODEL || 'gemini-2.5-flash').trim(),
    'gemini-2.0-flash',
    'gemini-1.5-flash',
  ],
  geminiQualityModels: [
    (process.env.GEMINI_QUALITY_MODEL || 'gemini-2.5-pro').trim(),
    'gemini-2.5-flash',
  ],
  openaiFastModel: (process.env.OPENAI_FAST_MODEL || 'gpt-4.1-mini').trim(),
  openaiQualityModel: (process.env.OPENAI_QUALITY_MODEL || 'gpt-4.1').trim(),
  anthropicFastModel: (process.env.ANTHROPIC_FAST_MODEL || 'claude-haiku-4-5').trim(),
  anthropicQualityModel: (process.env.ANTHROPIC_QUALITY_MODEL || 'claude-sonnet-4-5').trim(),
  aiMaxRetries: 3,

  // Starter-Key Rate Limiting
  rateLimitWindowSeconds: Number(process.env.RATE_LIMIT_WINDOW_SECONDS || 3600),
  guestAiRateLimit: Number(process.env.GUEST_AI_RATE_LIMIT || 5),
  starterAiRateLimit: Number(process.env.STARTER_AI_RATE_LIMIT || 15),

  // Workspace Drive/Docs constants (for legacy migration + on-demand Google Docs)
  legacyDriveDbFilename: 'Automated_Meal_Planner_DB.json',
  parentRecipesFolderName: 'Meal Plan Recipes',

  // Legal & Analytics
  privacyPolicyUrl: (process.env.PRIVACY_POLICY_URL || 'https://www.milehighdataviz.com/privacy').trim(),
  termsUrl: (process.env.TERMS_URL || 'https://www.milehighdataviz.com/terms').trim(),
  gaMeasurementId: (process.env.GA_MEASUREMENT_ID || '').trim(),
};
