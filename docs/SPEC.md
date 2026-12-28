# Meal Planning Assistant — Holistic MHDV Standards Alignment & Modernization Specification

- **Product Name:** `Meal Planning Assistant` (part of `www.milehighdataviz.com`)
- **Production URL:** `https://mealplanner.milehighdataviz.com`
- **Dev Portal URL (Phase 5):** `https://dev-mealplanner.milehighdataviz.com`
- **GCP Project:** `meal-planning-app-507921`
- **Cloud Run Services:** `meal-planning-app` (Prod, `us-central1`) · `meal-planning-app-dev` (Dev Portal, added in Phase 5)
- **Chosen Strategy:** **Holistic 5-Phase Plan — Option 2 (Hybrid Flask + Thin Firestore) → Phase 5 (Canonical React/Node/Firestore Rebuild)**
- **Deployment Tier:** `Tier B (Phases 1–4)` → `Tier A CI/CD Dev → APPROVE → Prod (Phase 5)`
- **Status:** Approved v1.1 — Milestone 1 (Phases 1–4) Complete (Ready for Release / Phase 5)
- **Last Updated:** `2026-12-27`

> **Standards Compliance:** Authored against `C:\Users\philp\Documents\MHDV\Apps\_Standards\` (`01-UI-DESIGN-SYSTEM.md`, `02-CORE-FEATURES-UX.md`, `03-STANDARD-GCP-STACK.md`, `04-DEVELOPMENT-LIFECYCLE.md`, `templates/mhdv-tokens.css`, and `templates/SPEC-TEMPLATE.md`).

---

## 1. Overview, Vision & Holistic Strategy

The **Meal Planning Assistant** (`mealplanner.milehighdataviz.com`) is a live, Google OAuth-verified AI meal planning, grocery list consolidation, Google Calendar scheduling, and Google Drive recipe management application running on **Google Cloud Run** (`meal-planning-app-507921`). Currently built on **Python 3.12 / Flask / Gunicorn + Vanilla JS/CSS + Google Drive JSON**, it predates the Mile High Data Viz (MHDV) v1.0 App Standards.

Rather than choosing between a temporary patch or a risky "big bang" rewrite, this specification establishes a **holistic 5-phase modernization program** where **Phases 1–4 deliver immediate 100% MHDV visual, UX, security, and BYOK compliance via Option 2 (Hybrid Flask + Thin Firestore)** while intentionally laying the exact data, encryption, API, and GCP infrastructure foundation required for **Phase 5 (Canonical React 19 + Node 24/Express + Full Firestore + Tier A CI/CD Rebuild)** with **zero throwaway infrastructure work**.

### How Phases 1–4 Intentionally De-Risk Phase 5 (Zero-Rework Architecture)

| Foundation Built in Phases 1–4 | Reused Verbatim in Phase 5 (Canonical Rebuild) |
| :--- | :--- |
| **Firestore `users/{uid}` schema** (Phase 2) | Identical camelCase document contract (`SPEC-TEMPLATE.md`) read directly by Node/Express—**zero profile or BYOK key migration**. |
| **Cross-runtime AES-256-GCM format** (Phase 1–2) | Standard `iv:authTag:ciphertext` (base64) with shared 32-byte `ENCRYPTION_KEY` decrypts identically in Python (`cryptography`) and Node (`crypto`)—**users never re-enter API keys**. |
| **Standardized REST API contract** (Phases 1–3) | `/api/health`, `/api/auth/me`, `/api/profile`, `/api/profile/ai-key*`, `/api/account/*`, and domain `/api/*` payloads remain stable across the backend swap. |
| **MHDV UI Shell & Design Tokens** (Phase 3) | Approved `#16445C` Teal + `#0D2533` Left Sidebar Shell and Profile A→B→C→D layout become the exact UX blueprint for React 19 + Tailwind v4. |
| **Secret Manager, Artifact Registry & IAM SA** (Phase 4) | Same GCP secrets, Docker repo, and runtime service account reused 1:1 by the Node 24 Cloud Run container. |
| **OAuth Client ID & Redirect URI** (All Phases) | Keeping `meal-planning-app-507921`, the same OAuth Web Client ID, verified scopes, and `/auth/callback` preserves **Google OAuth General Use Verification** across the cutover. |

---

## 2. MHDV Standards Alignment Matrix

| Standard Area | Current State (As-Is) | After Phases 1–4 (Option 2 Hybrid) | After Phase 5 (Canonical Rebuild) |
| :--- | :--- | :--- | :--- |
| **UI Template (`01`)** | Mineral Forest (`#F2EFE9` / `#566555`), top header + mobile bottom nav, `DM Sans`, emoji icons | **MHDV Deep Teal (`#16445C`) + Left Sidebar Shell (`264px` `#0D2533`)**, `mhdv-tokens.css`, `Plus Jakarta Sans`/`Inter`/`JetBrains Mono`, `mhdv-logo.png`, SVG icons ✅ | Same MHDV UI rendered via **React 19 + Tailwind v4 + `lucide-react`** (shared portfolio components) ✅ |
| **Dev Palette Inspector (`01`)** | **Exposed in Production** (`/palette-tester` & `/static/palette_tester.html`) | Deleted `static/palette_tester.html`; gated strictly to `local`/`dev`, bound to `--mhdv-*` ✅ | Standard `LocalhostPaletteEditor` component (excluded in production build) ✅ |
| **Runtime & Frontend (`03`)** | Python 3.12 / Flask + Vanilla JS/CSS on Cloud Run | Python 3.12 / Flask + Vanilla JS/CSS on Cloud Run *(Documented Transition Exception)* | **React 19 + TS + Vite + Tailwind v4 + Node 24 / Express / TS + Zod** on Cloud Run ✅ |
| **Database (`03`)** | Google Drive JSON (`Automated_Meal_Planner_DB.json`) + GCS `users_registry.json` | **Thin Firestore** (`users/{uid}` for profile, encrypted BYOK keys, login tracking; retires GCS blob) + Drive JSON for recipes ✅ | **Full Firestore Native Mode** (`users/{uid}` + `recipes`/`mealPlans` subcollections) + one-time non-destructive Drive import ✅ |
| **Google OAuth & Sessions (`02`)** | PKCE Verified; raw `client_secret` & tokens in unencrypted cookie; `SECURE=False`; Guest write leak | Encrypted token cookie (no `client_secret`), `SECURE=True` in prod, `local`-only `OAUTHLIB_INSECURE_TRANSPORT`, `401` on all mutating routes, local `DEV_MOCK_AUTH` ✅ | Same verified OAuth Client ID & `/auth/callback` in Node (`google-auth-library`) + signed HTTP-only cookie ✅ |
| **Unified Profile Page (`02`)** | Split across `Preferences` & `Settings`; no Export or Delete | Unified **Profile & Settings** in strict **A → B → C → D** order + `GET /api/account/export` + `DELETE /api/account` (`DELETE` confirm) ✅ | Identical Profile A→B→C→D React page + atomic Firestore cascade deletion ✅ |
| **Multi-Provider BYOK AI (`02`)** | Gemini-only, plaintext in session cookie, `type="text"`, no key test, no rate limit | **Hybrid Starter + BYOK** (**Google Gemini, OpenAI, Anthropic**), `fast`/`quality` tiers, AES-256-GCM in Firestore, **Test Key**, starter-key rate limiting ✅ | Unified `services/ai.ts` (`@google/genai`, `openai`, `@anthropic-ai/sdk`) reading the exact same encrypted Firestore `aiConfig` ✅ |
| **New User Signup Alert (`02`)** | GCS `users_registry.json` + `[NEW_USER_ALERT]` | Firestore `users/{uid}` first-login check + structured `[NEW_USER_ALERT]` with `app_name` ✅ | Same Firestore check + `[NEW_USER_ALERT]` ✅ |
| **Legal & Privacy Links (`02`)** | Settings tab only; broken `mailto:` link | Persistent App Footer & Landing Footer (`milehighdataviz.com`, `/privacy`, `/terms`) + updated `privacy-policy.html` ✅ | Same persistent links + `privacy-policy.html` updated for Firestore recipe storage ✅ |
| **GCP Infra & CI/CD (`03`/`04`)** | Plaintext `.env` in `deploy.ps1`, deprecated `gcr.io`, no `/api/health` | **Secret Manager**, **Artifact Registry**, dedicated runtime SA, `/api/health`, pre-deploy `pytest` gate, standard `docs/` ✅ | **Tier A GitHub Actions CI/CD** (WIF, `ci.yml`, `deploy-dev.yml` → `dev-mealplanner` → manual `APPROVE` → `promote-prod.yml`) ✅ |

---

## 3. Architecture Evolution

### 3.1 Phases 1–4 Target Architecture (Option 2: Hybrid Flask + Thin Firestore)

```text
Browser ──HTTPS──► Cloud Run: meal-planning-app (mealplanner.milehighdataviz.com)
                     ├── Jinja2 SPA Shell (Left Sidebar App Shell + mhdv-tokens.css)
                     ├── Auth & Session Middleware (OAuth 2.0 PKCE, AES-GCM Encrypted Cookie,
                     │                              Guest Mode Guard, Local DEV_MOCK_AUTH)
                     ├── Rate Limiter (Per-IP / Per-Session caps on Starter/Guest AI calls)
                     ├── Unified AI Adapter (services/ai_service.py: Gemini / OpenAI / Anthropic)
                     ├── Crypto Utility (core/crypto.py — AES-256-GCM, cross-runtime format)
                     ├── Standard Baseline (/api/health, /api/auth/me, /api/profile*, /api/account/*)
                     └── Domain REST API (/api/*)
                           │
         ┌─────────────────┼──────────────────┬───────────────────────────┐
         ▼                 ▼                  ▼                           ▼
  Cloud Firestore    Secret Manager     User's Google Workspace     User's AI Provider
  (Native Mode)      (OAuth secret,     • Drive (DB JSON + Docs)    • Google Gemini
  users/{uid}         SESSION_SECRET,   • Calendar (Dinners +       • OpenAI
  • profile           ENCRYPTION_KEY,     Groceries Checklist)      • Anthropic
  • aiConfig (enc)    GEMINI_API_KEY)
  • login tracking
```

### 3.2 Phase 5 Target Architecture (Canonical MHDV Stack)

```text
                    Squarespace DNS (*.milehighdataviz.com)
                      ├── mealplanner.milehighdataviz.com     ──► Cloud Run: meal-planning-app (users)
                      └── dev-mealplanner.milehighdataviz.com ──► Cloud Run: meal-planning-app-dev (dev_users)
                                                                          │
                    ┌─────────────────────────────────────────────────────┼───────────────────────────────┐
                    │  Single Cloud Run Container (Node 24 + Express + React 19 SPA + Zod)                │
                    │  ├── Static Frontend (client/dist — React 19 + Tailwind v4 + lucide-react)          │
                    │  ├── OAuth 2.0 & Signed Session Middleware (same verified client & /auth/callback)  │
                    │  ├── Unified Multi-Provider AI Adapter (services/ai.ts: Gemini/OpenAI/Anthropic)    │
                    │  ├── One-Time Drive → Firestore Migration Bridge (idempotent, non-destructive)      │
                    │  └── REST API (/api/*) + Health Check (/api/health)                                 │
                    └───────┬──────────────────────────┬──────────────────────────┬───────────────────────┘
                            ▼                          ▼                          ▼
                   Cloud Firestore            Cloud Secret Manager       External / User APIs
                   users/{uid}                (Reused from Phase 4)      • Google Calendar & Docs
                     ├── preferences (map)                               • Drive (on-demand Docs +
                     ├── recipes/{id}                                      one-time legacy import)
                     └── mealPlans/{id}                                  • Gemini / OpenAI / Anthropic
```

---

## 4. Data Model & Cross-Runtime Contracts

### 4.1 Cross-Runtime AES-256-GCM Ciphertext Specification
To ensure BYOK keys encrypted in **Phase 2 (Python)** decrypt seamlessly in **Phase 5 (Node.js)** with zero user disruption:
- **Key:** `ENCRYPTION_KEY` = 32-byte key stored as 64 lowercase hex characters in Secret Manager (`openssl rand -hex 32`).
- **Cipher:** AES-256-GCM with a freshly generated **12-byte random IV** and **16-byte authentication tag**.
- **Serialized Wire Format:** `v1:<base64(iv)>:<base64(authTag)>:<base64(ciphertext)>`
- **Python (`core/crypto.py`):** `AESGCM(bytes.fromhex(key)).encrypt(iv, plaintext.encode('utf-8'), None)` splits trailing 16 bytes as `authTag` and leading bytes as `ciphertext`.
- **Node (`server/src/utils/crypto.ts`):** `crypto.createCipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv)` + `cipher.getAuthTag()`.
- **Verification:** Both Python and Node test suites include a shared test vector proving byte-for-byte cross-runtime encrypt/decrypt parity.

### 4.2 Cloud Firestore — `users/{uid}` (Introduced in Phase 2, Reused in Phase 5)
Collection name controlled by `FIRESTORE_USERS_COLLECTION` (`users` in Prod, `dev_users` in Dev Portal; local JSON fallback `data/local-users.json` when `DATA_STORE=local`). Document ID is the immutable Google OAuth `sub` (subject ID).

```ts
interface UserDoc {
  uid: string;                        // Google OAuth 'sub'
  email: string;
  displayName: string;
  photoUrl?: string | null;

  // Standard Multi-Provider BYOK AI Config (Phase 2 → Phase 5)
  aiConfig: {
    provider: 'gemini' | 'openai' | 'anthropic';
    modelTier: 'fast' | 'quality';
    encryptedApiKey: string | null;   // v1:<b64iv>:<b64tag>:<b64ct>
    keyLast4: string | null;
    updatedAt: string | null;         // ISO-8601
  };

  // Phase 5 Domain Preferences (mirrored from Drive DB upon migration)
  preferences?: {
    allergies: string;
    dietaryPreferences: string;
    cuisinePreferences: Record<string, 'prefer' | 'avoid'>;
    dinersCount: number;
    defaultMealTime: string;
    defaultGroceryTime: string;
    skipWelcomePage: boolean;
    pantryIngredients: string[];
  };

  // Lifecycle & Migration Metadata
  createdAt: string;                  // ISO-8601 (first sign-in)
  updatedAt: string;
  lastLoginAt: string;
  loginCount: number;
  driveMigratedAt?: string | null;    // Set in Phase 5 once Drive JSON is imported
  driveBackupFileId?: string | null;  // Reference to untouched legacy Drive JSON
}
```

### 4.3 Public AI Config Returned to Client (All Phases)
Raw or encrypted keys are **never** returned to the browser, logged, or included in exports:
```ts
interface PublicAiConfig {
  provider: 'gemini' | 'openai' | 'anthropic';
  modelTier: 'fast' | 'quality';
  hasCustomApiKey: boolean;
  keyLast4: string | null;
  mode: 'hybrid_starter';
  starterKeyAvailable: boolean;
}
```

### 4.4 Phase 5 Domain Subcollections (Added in Phase 5)
All user meal planning records live strictly under `users/{uid}`:
- **`users/{uid}/recipes/{recipeId}`** — Replaces `recipeLibrary` + `recipeRatings` maps:
  - `name`, `normalizedName`, `description`, `prepTime`, `cookTime`, `ingredients[]`, `instructions[]`, `originalDiners`, `docUrl`, `docId`, `isFavorite`, `rating` (0–5), `lastScheduledDate`, `dateAdded`, `updatedAt`.
- **`users/{uid}/mealPlans/{planId}`** (with active pointer `users/{uid}/mealPlans/active` + archived history docs):
  - `recipes[]`, `approved`, `selectedTags[]`, `pantryIngredients[]`, `lockedIndices[]`, `shoppingList[]`, `checkedItems[]`, `customItems[]`, `executionResult`, `generatedAt`, `updatedAt`.

### 4.5 Drive JSON Continuity (Phases 1–4) & Non-Destructive Migration (Phase 5)
- **Phases 1–4:** Recipes, preferences, ratings, and active meal plans remain in `Automated_Meal_Planner_DB.json` in the user's Google Drive (`schemaVersion: 1` unchanged for recipes). User profile metadata, login alerts, and encrypted BYOK `aiConfig` live in Firestore `users/{uid}`, retiring the non-atomic GCS `users_registry.json` blob (with a one-time seed from existing GCS registry records if desired).
- **Phase 5 Migration Bridge:** On a user's first login after Phase 5 cutover, if `userDoc.driveMigratedAt` is null and the user has `Automated_Meal_Planner_DB.json` in Drive:
  1. Server reads `Automated_Meal_Planner_DB.json` via `drive.file`.
  2. Writes `preferences`, `recipes/*`, and `mealPlans/active` into Firestore in batched writes.
  3. Sets `driveMigratedAt = now` and `driveBackupFileId = fileId` on `users/{uid}`.
  4. **Never deletes or modifies** the user's original Drive file—preserving a safe archival copy.

---

## 5. Detailed Functional Requirements

### 5.1 Phase 1 — Security Hardening, Baseline Endpoints & Crypto (Flask)
Close all production audit findings immediately:
1. **Cookie & OAuth Security (`core/auth.py`, `config.py`):**
   - Stop storing `client_id` and `client_secret` in Flask's session cookie; inject both server-side from `Config` when reconstructing `Credentials`.
   - Encrypt the OAuth token payload stored in the session cookie using `core/crypto.py` (AES-256-GCM) so access/refresh tokens are opaque to client inspection.
   - Capture Google's immutable `sub` (`id` from `oauth2/v2/userinfo`) in `session[SESSION_USER_KEY]["uid"]` for Firestore `users/{uid}` keying.
   - Set `SESSION_COOKIE_SECURE = (APP_ENV != "local")`.
   - Only set `OAUTHLIB_INSECURE_TRANSPORT=1` when `APP_ENV == "local"`.
2. **Guest Mode Isolation (`routes/api.py`):**
   - Enforce `require_credentials()` (returning `401 Unauthorized`) on `/api/preferences`, `/api/preferences/skip-welcome`, `/api/meal-plan/active`, `/api/recipes/history`, `/api/recipes/favorite`, `/api/recipes/rating`, `/api/shopping/sync`, `DELETE /api/recipes`, `/api/recipes/import/interpret`, `/api/recipes/import/save`, `/api/profile*`, and `/api/account/*`.
   - Unauthenticated guests may only call `GET /api/health`, `GET /api/auth/me`, `GET /api/data` (default template), `POST /api/meal-plan/generate` (ephemeral, rate-limited), and `POST /api/meal-plan/reroll` (ephemeral, rate-limited).
3. **Standard Baseline & Hygiene:**
   - Add `GET /api/health` → `{ status: "ok", appEnv, version, schemaVersion }`.
   - Add `GET /api/auth/me` → `{ authenticated, appEnv, version, user, aiConfig }`.
   - Add `POST /api/auth/logout` (keep `GET /auth/logout` temporarily only if needed during transition, then remove in Phase 3).
   - Add local-only `POST /api/auth/dev-login` gated strictly to `DEV_MOCK_AUTH=true` AND `APP_ENV == "local"` (returns `404` otherwise).
   - Sanitize `@api_bp.errorhandler(Exception)` so unhandled `500`s log tracebacks server-side and return generic JSON to clients.
   - Fix `templates/index.html` line 756 (`schemaVersion: {{ schema_version }}`) and line 614 (`mailto:phil@milehighdataviz.com?subject=...`).
   - Reconcile `GOOGLE_OAUTH_SCOPES` in `config.py` vs. `docs_service.py` / `README.md` (`documents` vs. `drive.file`).
   - Immediately **delete `static/palette_tester.html`** and gate `/palette-tester` to `APP_ENV in ("local", "dev")` (`404` in production).

### 5.2 Phase 2 — Thin Firestore Metadata Layer & Multi-Provider BYOK AI (Flask)
1. **Firestore Metadata Service (`services/user_store.py`):**
   - Implements `FirestoreUserStore` (using `google-cloud-firestore`) and `LocalUserStore` (`data/local-users.json` when `DATA_STORE=local` or `APP_ENV=local` without GCP creds).
   - Replaces GCS `core/user_registry.py` first-login detection: upserts `users/{uid}` on OAuth callback, increments `loginCount`, updates `lastLoginAt`, and emits structured Cloud Logging `[NEW_USER_ALERT]` (including `app_name: "meal-planner"`) on first sign-in—catching any failure so login is never blocked.
   - Stores and retrieves `profile` (`displayName`) and encrypted `aiConfig`.
2. **Unified Multi-Provider AI Adapter (`services/ai_service.py`):**
   - Adds `google-genai`, `openai`, `anthropic`, `cryptography`, and `google-cloud-firestore` to `requirements.txt`.
   - Single provider-agnostic interface (`generate_json(...)` and `test_api_key(...)`) used by meal plan generation, single-recipe reroll, recipe import interpretation, and key testing:
     - **Google Gemini:** `fast` → `gemini-2.5-flash` (with cascade fallback), `quality` → `gemini-2.5-pro`; native JSON schema mode.
     - **OpenAI:** `fast` → `gpt-4.1-mini` / `gpt-4o-mini`, `quality` → `gpt-4.1` / `gpt-4o`; structured JSON output.
     - **Anthropic:** `fast` → `claude-haiku-4-5`, `quality` → `claude-sonnet-4-5`; strict JSON schema prompt + fence stripping (`parse_json_from_model_output`).
   - Exponential backoff on transient `429` / `500` / `502` / `503` / `504`, plus clear error messages for invalid key / billing quota.
   - **Starter-Key Rate Limiter:** Per-IP / per-session caps (e.g., `5 req/hr` Guest, `15 req/hr` signed-in Starter Key); bypassed automatically when using a custom BYOK key.
3. **Profile, BYOK & Account Endpoints (`services/account_service.py`):**
   - `GET / PATCH /api/profile` — Reads/updates `displayName` and profile settings.
   - `PUT /api/profile/ai-key` — Encrypts key via `core/crypto.py` and saves `provider`, `modelTier`, `encryptedApiKey`, `keyLast4` to `users/{uid}.aiConfig`.
   - `POST /api/profile/ai-key/test` — Lightweight live probe against the selected provider (accepts either a newly pasted candidate key or tests the saved decrypted key).
   - `DELETE /api/profile/ai-key` — Clears custom key and reverts to Hybrid Starter Key.
   - `GET /api/account/export` — Merges Firestore `users/{uid}` (secrets stripped) + Drive `Automated_Meal_Planner_DB.json` and returns downloadable `meal-planner-export-YYYY-MM-DD.json`.
   - `DELETE /api/account` — Requires `{ "confirm": "DELETE" }`; moves `Automated_Meal_Planner_DB.json` in Drive to Trash (plus optional recipe docs if `deleteDriveDocs: true`), deletes `users/{uid}` in Firestore, clears session cookie.

### 5.3 Phase 3 — MHDV UI Design System, Left Sidebar App Shell & Unified `/profile`
1. **Tokens & Branding (`01-UI-DESIGN-SYSTEM.md`):**
   - Copy `_Standards/templates/mhdv-tokens.css` → `static/css/mhdv-tokens.css`.
   - Copy `website/public/assets/images/favicon.png` → `static/img/mhdv-logo.png` (favicon + `36×36px` sidebar badge).
   - Load `Plus Jakarta Sans`, `Inter`, and `JetBrains Mono` from Google Fonts.
   - Refactor `static/css/styles.css` to use `--mhdv-*` tokens exclusively (`#16445C` brand, `#F6F8F9` canvas, `#FFFFFF` cards, `#DFE5E9` borders, `#C97B2B` AI accent, `#0D2533` sidebar).
2. **Left Sidebar App Shell (`264px` Desktop / Slide-Over Drawer `< 1024px`):**
   - Replaces top `<header>` and mobile `.bottom-nav`.
   - Optional full-width amber `DEV PORTAL` banner strictly when `APP_ENV == 'dev'`.
   - Crisp `16px` inline SVG nav icons (no raw emojis in sidebar nav):
     - Primary Nav: `Home`, `Planner` *(with amber `AI` pill)*, `Recipes & History`, `Preferences`
     - Secondary Nav: `Profile & Settings`
   - Sidebar Status Strip: Drive/Calendar connection dot + active AI key pill (clicks to Profile Section B).
   - Sidebar User Footer: avatar/initials, Display Name, Email, single-click `POST /api/auth/logout` icon button (or **Sign In with Google** button in Guest Mode).
   - Persistent Main Footer: `Meal Planner · Mile High Data Viz` (`https://www.milehighdataviz.com`) | `Privacy Policy` (`https://www.milehighdataviz.com/privacy`) | `Terms of Service` (`https://www.milehighdataviz.com/terms`).
3. **Unified Profile & Settings View (`#profile`, Strict A → B → C → D Order):**
   - **Section A — Personal Profile:** Avatar, editable Display Name, Google Email, startup preference (`Skip welcome screen`), Save Changes + toast.
   - **Section B — AI Provider & API Keys:** Provider segmented selector (`Google Gemini` | `OpenAI` | `Anthropic`), Model Tier (`Fast / Economical` | `High Quality`), `type="password"` key input with dynamic "Get an API key →" link, active key status pill, **Test Key**, **Save Key**, **Remove Key**.
   - **Section C — Connected Integrations & App Info:** Drive DB version/status, Calendar sync schedule summary, concise privacy summary, feedback link.
   - **Section D — Data Portability & Danger Zone:** **Export My Data** button + red-bordered **Delete My Account** card with typed `DELETE` confirmation + optional checkbox for trashing recipe Google Docs.
4. **Dev-Only Palette Inspector & Dead Code Cleanup:**
   - Lightweight floating Palette Inspector rendered strictly when `APP_ENV in ('local', 'dev')`, bound to `--mhdv-*` tokens with the 5 canonical MHDV presets, `localStorage` persistence, **Reset to Default**, and **Copy `:root` CSS**.
   - Remove legacy `google.script.run` compatibility shim from `static/js/api_client.js` and update `app.js` to call `apiClient.*` directly.

### 5.4 Phase 4 — GCP Infrastructure Hygiene, Docs & Release (Tier B)
1. **Secret Manager Migration (`03-STANDARD-GCP-STACK.md`):**
   - Store `google-oauth-client-secret`, `session-secret`, `encryption-key`, and `gemini-starter-api-key` in GCP Secret Manager (`meal-planning-app-507921`).
   - Update `deploy.ps1` and `deploy.sh` to mount secrets via `--set-secrets` (never reading `.env` secrets into `--set-env-vars`).
2. **Artifact Registry & Dedicated Service Account:**
   - Create Artifact Registry Docker repository `us-central1-docker.pkg.dev/meal-planning-app-507921/meal-planning-app` (retiring deprecated `gcr.io`).
   - Create least-privilege runtime SA `meal-planner-runtime@meal-planning-app-507921.iam.gserviceaccount.com` with `roles/datastore.user`, `roles/secretmanager.secretAccessor`, `roles/logging.logWriter`.
   - Add pre-deploy `pytest -v` check and post-deploy `GET /api/health` smoke test to `deploy.ps1` / `deploy.sh`.
3. **Documentation & Website Privacy Policy:**
   - Standardize repo docs: `docs/DOCS.md`, `docs/SPEC.md`, `docs/DEPLOYMENT.md`, `docs/FEATURES.md`, `docs/SUMMARY.md`, `docs/CLEANUP.md`.
   - Update `website/public/privacy-policy.html` to disclose Firestore profile/BYOK metadata storage, multi-provider BYOK AI (Google/OpenAI/Anthropic), and Export/Delete controls.

### 5.5 Phase 5 — Canonical Stack Rebuild (React 19 + Node 24/Express + Full Firestore + Tier A CI/CD)
Executed once Phases 1–4 are live and stable, inside the **same GCP project (`meal-planning-app-507921`)** using the standard MHDV monorepo layout (`shared/`, `client/`, `server/`):

1. **5A — Monorepo Scaffold & Express Backend Port (~16–20 hrs):**
   - Scaffold `shared/` (Zod schemas & TypeScript types), `server/` (Node 24 + Express + TS), `client/` (React 19 + TS + Vite + Tailwind v4 + `lucide-react`), and multi-stage Node 24 `Dockerfile`.
   - Port OAuth 2.0 PKCE + signed HTTP-only cookie middleware (`google-auth-library`), keeping `/auth/callback` as the registered redirect URI so existing Google OAuth Verification remains untouched.
   - Port unified `services/ai.ts` (`@google/genai`, `openai`, `@anthropic-ai/sdk`) reusing the exact `users/{uid}.aiConfig` and `v1:` AES-256-GCM ciphertext created in Phase 2.
   - Port domain services: `shopping.ts` (5-aisle taxonomy & unit consolidation), `calendar.ts` (dinner + Groceries events), `docs.ts` (on-demand Google Docs in `Meal Plan Recipes`), and `firestoreStore.ts` (with `local` JSON fallback).
2. **5B — Transparent Drive-to-Firestore Recipe Migration Bridge (~8–10 hrs):**
   - Implement idempotent first-login import reading `Automated_Meal_Planner_DB.json` from Drive into `users/{uid}` (`preferences`, `recipes/*`, `mealPlans/active`) while leaving the Drive file intact as backup and stamping `driveMigratedAt`.
   - Update `GET /api/account/export` and `DELETE /api/account` to operate atomically across all Firestore subcollections (`users/{uid}/recipes/*`, `users/{uid}/mealPlans/*`, `users/{uid}`).
3. **5C — React 19 + Tailwind v4 SPA Port (~18–26 hrs):**
   - Build canonical components matching `Job Search App` / `Address Book`: `AppShell`, `AuthContext`, `LocalhostPaletteEditor` (excluded in production), `LoginLandingPage`, `ProfilePage` (A→B→C→D).
   - Port domain pages with strong typing & responsive polish:
     - `PlannerPage` (quick presets, pantry tags, meal count, lock/reroll/reorder cards, calendar approval, **Offline Grocery Mode** with `localStorage` sync),
     - `HistoryPage` (Full History & Favorites subtabs, star ratings, reuse staging, AI Import Recipe modal, on-demand Create/Open Google Doc, multi-delete confirmation),
     - `PreferencesPage` (allergies, dietary/cuisine preferences, diners, meal & grocery times).
4. **5D — Tier A CI/CD, Dev Portal & Zero-Downtime Cutover (~8–12 hrs):**
   - Provision `github-deployer` SA + Workload Identity Federation (`scripts/setup-gcp-cicd.ps1`).
   - Add `.github/workflows/ci.yml`, `deploy-dev.yml`, and `promote-prod.yml` (manual `APPROVE` gate).
   - Provision `meal-planning-app-dev` Cloud Run service (`APP_ENV=dev`, `FIRESTORE_USERS_COLLECTION=dev_users`) and map `dev-mealplanner.milehighdataviz.com` via Squarespace DNS `CNAME` → `ghs.googlehosted.com`.
   - Update `website/public/privacy-policy.html` to reflect full Firestore storage for recipes/meal plans.
   - Run full regression verification on `dev-mealplanner.milehighdataviz.com` (including legacy Drive JSON import test with a real account).
   - Promote SHA-pinned Node 24 container digest to `meal-planning-app` (Prod). Previous Python/Flask Cloud Run revision remains available for **instant 1-click rollback** in Cloud Run Console if needed.

---

## 6. Standardized REST API Contract (Stable Across Phases 1–5)

### 6.1 Standard MHDV Baseline Endpoints

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Cloud Run health check (`200 OK`: `{ status: "ok", appEnv, version, schemaVersion }`) |
| `GET` | `/auth/login` *(alias `/api/auth/google`)* | Public | Starts Google OAuth 2.0 PKCE flow |
| `GET` | `/auth/callback` | Public | Completes OAuth, upserts `users/{uid}`, emits `[NEW_USER_ALERT]` on first login, sets cookie |
| `POST` | `/api/auth/logout` | Session | Clears session cookie |
| `GET` | `/api/auth/me` | Public/Session | Returns `{ authenticated, appEnv, version, user, aiConfig (PublicAiConfig) }` |
| `POST` | `/api/auth/dev-login` | Local Only | Offline mock auth when `DEV_MOCK_AUTH=true` & `APP_ENV=local` (`404` otherwise) |
| `GET` / `PATCH` | `/api/profile` | Required (`401`) | Reads or updates `displayName` and profile settings |
| `PUT` | `/api/profile/ai-key` | Required (`401`) | Encrypts (`v1:` AES-256-GCM) & saves provider, modelTier, API key in Firestore |
| `POST` | `/api/profile/ai-key/test` | Required (`401`) | Live lightweight API key verification against Gemini / OpenAI / Anthropic |
| `DELETE` | `/api/profile/ai-key` | Required (`401`) | Removes custom BYOK key (reverts to Starter Key) |
| `GET` | `/api/account/export` | Required (`401`) | Downloads `meal-planner-export-YYYY-MM-DD.json` (secrets stripped) |
| `DELETE` | `/api/account` | Required (`401`) | Validates `{ confirm: "DELETE" }`, purges Firestore + Drive DB (+ optional docs), clears cookie |

### 6.2 Domain Endpoints (Consistent Contract Across Flask & Node)

| Method | Endpoint | Auth | Notes |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/data` | Guest or Auth | Guest returns default template + `PublicAiConfig`; Auth returns user preferences, plan, library, ratings |
| `POST` | `/api/meal-plan/generate` | Guest or Auth | Rate-limited on Starter Key; Guest is ephemeral (no persistence) |
| `POST` | `/api/meal-plan/reroll` | Guest or Auth | Rate-limited on Starter Key; Guest is ephemeral |
| `PUT` | `/api/meal-plan/active` | Required (`401`) | Persists reordered/edited recipes in active plan |
| `POST` | `/api/meal-plan/approve` | Required (`401`) | Schedules Google Calendar dinner & Groceries events |
| `POST` | `/api/preferences` | Required (`401`) | Updates dietary, allergy, cuisine, diners, meal/grocery times |
| `POST` | `/api/preferences/skip-welcome` | Required (`401`) | Updates startup preference |
| `GET` | `/api/recipes/history` | Required (`401`) | Returns history & favorites |
| `POST` | `/api/recipes/create-doc` | Required (`401`) | Creates on-demand Google Doc in `Meal Plan Recipes` |
| `POST` | `/api/recipes/favorite` | Required (`401`) | Toggles favorite & caches recipe |
| `POST` | `/api/recipes/rating` | Required (`401`) | Sets 0–5 star rating |
| `DELETE` | `/api/recipes` | Required (`401`) | Deletes recipes & trashes associated Google Docs |
| `POST` | `/api/recipes/import/interpret` | Required (`401`) | Structures pasted recipe text via unified AI adapter |
| `POST` | `/api/recipes/import/save` | Required (`401`) | Saves interpreted recipe to library |
| `POST` | `/api/shopping/sync` | Required (`401`) | Syncs checked & custom grocery checklist items |

---

## 7. Standardized Environment Variables & Secrets

### 7.1 Secret Manager (`meal-planning-app-507921`)
| Secret Name | Runtime Env Var | Purpose |
| :--- | :--- | :--- |
| `google-oauth-client-secret` | `GOOGLE_CLIENT_SECRET` | Raw `GOCSPX-...` OAuth client secret |
| `session-secret` | `SESSION_SECRET` | 32-byte hex session signing key |
| `encryption-key` | `ENCRYPTION_KEY` | 32-byte hex AES-256-GCM key (shared across Flask & Node) |
| `gemini-starter-api-key` | `GEMINI_API_KEY` | Rate-limited Hybrid starter key |

### 7.2 Non-Secret Runtime Environment Variables
`APP_ENV` (`local` | `dev` | `production`), `PORT` (`8080`), `APP_ORIGIN` (`https://mealplanner.milehighdataviz.com`), `GCP_PROJECT_ID` (`meal-planning-app-507921`), `DATA_STORE` (`local` | `firestore`), `FIRESTORE_USERS_COLLECTION` (`dev_users` | `users`), `STORAGE_MODE` (`drive` | `local` — Phases 1–4 only), `GOOGLE_CLIENT_ID`, `GOOGLE_REDIRECT_URI`, `PRIVACY_POLICY_URL` (`https://www.milehighdataviz.com/privacy`), `TERMS_URL` (`https://www.milehighdataviz.com/terms`), `GA_MEASUREMENT_ID`, `DEV_MOCK_AUTH` (local `.env` only).

---

## 8. Holistic Implementation Roadmap & Verification Gates

| Phase | Scope & Deliverables | Est. Effort | Ship / Verification Gate |
| :--- | :--- | :---: | :--- |
| **Phase 1: Security & Baseline Hardening** *(Flask)* | `core/crypto.py` (cross-runtime AES-GCM), encrypted OAuth cookie (no `client_secret`), `SESSION_COOKIE_SECURE`, `local`-only insecure transport & `DEV_MOCK_AUTH`, `401` on all mutating routes, sanitized `500`s, `/api/health`, `/api/auth/me`, `POST /api/auth/logout`, delete `static/palette_tester.html`, gate `/palette-tester`, fix `index.html` Jinja & `mailto:` bugs. | **4–6 hrs** | `pytest -v` passes including new security/cookie/auth-guard tests; `/palette-tester` returns `404` when `APP_ENV=production`. |
| **Phase 2: Thin Firestore Metadata & Multi-Provider BYOK** *(Flask)* | Enable Firestore Native Mode (`us-central1`), `services/user_store.py` (`users/{uid}` + local fallback, retiring GCS blob), `[NEW_USER_ALERT]`, `services/ai_service.py` (Gemini + OpenAI + Anthropic, `fast`/`quality`, retries, `test_api_key`), starter-key rate limiter, `/api/profile`, `/api/profile/ai-key*`, `/api/account/export`, `DELETE /api/account`. | **8–10 hrs** | Unit & integration tests pass for all 3 AI providers, AES-GCM round-trip vector, rate limiting, sanitized export, and account deletion. |
| **Phase 3: MHDV UI Shell & Unified Profile** *(Flask)* | `mhdv-tokens.css`, `mhdv-logo.png`, Google Fonts, Left Sidebar App Shell (`264px` `#0D2533`, mobile `<1024px` drawer, SVG nav icons, status strip, user footer, legal footer, `DEV PORTAL` banner), unified Profile A→B→C→D view, dev-only `--mhdv-*` Palette Inspector, prune `google.script.run` shim. | **8–12 hrs** | Desktop (`1440px`) & mobile (`375px`) visual verification, Guest Mode walkthrough, Profile Export/Delete & BYOK Test Key live check, `pytest -v` green. |
| **Phase 4: GCP Infra Hygiene, Docs & Hybrid Release** *(Tier B)* | Provision Secret Manager secrets, Artifact Registry repo, `meal-planner-runtime` SA; update `deploy.ps1` / `deploy.sh` with `--set-secrets`, pre-deploy `pytest`, post-deploy `/api/health`; standardize `docs/`; update `website/public/privacy-policy.html`. | **3–4 hrs** | **Production Milestone 1:** Meal Planning is live, secure, and 100% visually & functionally MHDV v1.0 compliant on Hybrid Flask + Firestore. |
| **Phase 5: Canonical Stack Rebuild & Tier A Cutover** *(React 19 + Node 24 + Full Firestore)* | **5A:** Monorepo (`shared/`, `client/`, `server/`) + Node 24/Express API reusing Phase 2 Firestore `users/{uid}` & AES-GCM key.<br>**5B:** Idempotent, non-destructive Drive → Firestore recipe migration bridge.<br>**5C:** React 19 + Tailwind v4 SPA port.<br>**5D:** Tier A GitHub Actions CI/CD + `dev-mealplanner.milehighdataviz.com` review + `APPROVE` prod cutover + `privacy-policy.html` update. | **50–68 hrs** | **Production Milestone 2:** `typecheck`, `test`, `build`, and Docker build pass; live Drive→Firestore import verified on `dev-mealplanner`; promoted via `APPROVE` with Flask revision retained for instant rollback. |

---

## 9. Risk Register & Mitigations

| Risk | Likelihood | Impact | Mitigation |
| :--- | :---: | :---: | :--- |
| **Loss of Google OAuth General Use Verification during Phase 5** | Low | High | Stay inside `meal-planning-app-507921`, reuse the exact OAuth Client ID, keep verified scopes unchanged, and keep `/auth/callback` as the redirect URI. |
| **Cross-Runtime BYOK Decryption Mismatch (Python → Node)** | Medium | Medium | Lock wire format (`v1:<b64iv>:<b64tag>:<b64ct>`) in Phase 1 and enforce identical static test vectors in both pytest and Vitest/Jest. |
| **User Recipe Loss During Phase 5 Drive → Firestore Migration** | Low | High | Migration is idempotent, batched, and **non-destructive** (never deletes `Automated_Meal_Planner_DB.json`); tested first on `dev-mealplanner` with `dev_users`. |
| **Starter Key Abuse in Guest Mode** | Medium | Medium | Enforce strict per-IP/session rate limits starting in Phase 2 (`429` with clear CTA to sign in or supply a free personal key). |
| **Scope Creep Between Phases 1–4 and Phase 5** | High | Medium | Treat **Milestone 1 (End of Phase 4)** as a clean, shippable release before starting Phase 5; defer net-new v2 features to `docs/FEATURES.md`. |

---

## 10. Post-Alignment V2 Backlog (Deferred to `docs/FEATURES.md`)
- Stripe 1-Year Premium Pass monetization (`docs/PREMIUM_TIER_ARCHITECTURE.md` — unblocked immediately once Phase 2 Firestore is live).
- Optional OAuth scope reduction / incremental authorization (Tier 1 `openid email profile` sign-in with opt-in Calendar/Docs connection after Phase 5 moves recipes off Drive).
- Intentional Leftover Engine ("Cook Once, Eat Twice") and drag-and-drop custom grocery aisle ordering.
- Print-friendly recipe card CSS (`@media print`).
