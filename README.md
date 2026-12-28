# Meal Planning Assistant — Mile High Data Viz

[![Google OAuth Verified](https://img.shields.io/badge/Google%20OAuth-Verified%20(General%20Use)-4285F4?logo=google&logoColor=white)](https://console.cloud.google.com/apis/credentials/consent?project=meal-planning-app-507921)
[![Cloud Run](https://img.shields.io/badge/Google%20Cloud%20Run-Deployed-34A853?logo=googlecloud&logoColor=white)](https://cloud.google.com/run)

AI-powered dinner meal planner, 5-aisle consolidated grocery checklist, Google Calendar scheduler, and Google Drive recipe manager at **[mealplanner.milehighdataviz.com](https://mealplanner.milehighdataviz.com)** (part of **[www.milehighdataviz.com](https://www.milehighdataviz.com)**).

Built in compliance with **MHDV App Standards v1.0** (`01-UI-DESIGN-SYSTEM`, `02-CORE-FEATURES-UX`, `03-STANDARD-GCP-STACK`, `04-DEVELOPMENT-LIFECYCLE`).

---

## Key Capabilities

- **MHDV Brand UI & Left Sidebar Shell:** Deep Teal (`#16445C`) + `#0D2533` sticky sidebar (`264px` desktop, collapsible `<1024px` drawer), `mhdv-tokens.css`, `Plus Jakarta Sans` / `Inter` / `JetBrains Mono`, persistent legal footer, and dev-only live Palette Inspector.
- **Multi-Provider BYOK AI (Hybrid Starter + Personal Key):** Supports **Google Gemini**, **OpenAI**, and **Anthropic** with `Fast / Economical` and `High Quality` tiers, AES-256-GCM encryption at rest in Cloud Firestore, live **Test Key** probing, automatic retries/fallback, and rate-limited Guest/Starter key protection.
- **Unified Profile & Account Controls:** Personal profile management, AI provider keys, Drive/Calendar diagnostics, one-click **Export My Data (JSON)** (secrets stripped), and **Delete My Account** Danger Zone (`DELETE` confirmation).
- **Google Workspace Integration (OAuth Verified for General Use):** Schedules dinner events and morning **🛒 Groceries** checklists on Google Calendar, stores recipe library in `Automated_Meal_Planner_DB.json` on Drive, and generates formatted recipe Google Docs on demand.
- **Aisle-Categorized Groceries & Offline Mode:** Consolidates duplicate ingredients across 5 store aisles (`🥬 Produce`, `🥩 Meat & Seafood`, `🧀 Dairy & Refrigerated`, `🥫 Pantry & Canned`, `🧂 Spices & Baking`) with offline `localStorage` checklist caching.

---

## Documentation

See **[docs/DOCS.md](docs/DOCS.md)** for the full documentation index:
- **[docs/SPEC.md](docs/SPEC.md)** — Approved holistic 5-phase MHDV alignment & canonical rebuild specification.
- **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)** — One-time GCP bootstrap, Secret Manager, Artifact Registry, Tier B release runbook, and rollback guide.
- **[docs/SUMMARY.md](docs/SUMMARY.md)** — Milestone completion log.
- **[docs/FEATURES.md](docs/FEATURES.md)** — Phase 5 rebuild & V2 backlog.
- **[docs/CLEANUP.md](docs/CLEANUP.md)** — Periodic cloud & tech-debt hygiene checklist.

---

## Local Development (Canonical Stack — React 19 + Node 24 + TypeScript)

### 1. Install Dependencies & Configure `.env`
```powershell
npm install
Copy-Item .env.example .env
```
For offline localhost UI development without live Google OAuth credentials, set `APP_ENV=local`, `DATA_STORE=local`, and `DEV_MOCK_AUTH=true`.

### 2. Run Dev Servers (Vite HMR + Express API)
```powershell
npm run dev
```
Visit `http://localhost:5173` (proxied to API on `http://localhost:8080`).

### 3. Typecheck, Test & Build
```powershell
npm run build
npm run typecheck
npm test
```

*(Note: Legacy Python/Flask runtime tests can still be executed via `.\.venv\Scripts\python.exe -m pytest -v` until archived after Production cutover.)*

---

## GCP Setup & Deployment (`meal-planning-app-507921`)

- **Verified Tier 2 OAuth Scopes (`config.py`):** `openid`, `userinfo.email`, `userinfo.profile`, `calendar`, `drive.file`.
- **One-Time GCP Bootstrap** (Firestore, Artifact Registry, `meal-planner-runtime` SA, Secret Manager):
  ```powershell
  .\scripts\setup-gcp-infra.ps1
  ```
- **Deploy to Cloud Run (Tier B — runs `pytest`, builds to Artifact Registry, mounts Secret Manager secrets, verifies `/api/health`):**
  ```powershell
  .\deploy.ps1
  # or on macOS/Linux:
  ./deploy.sh
  ```
