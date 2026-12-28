# Meal Planning Assistant — GCP Setup & Deployment Runbook

- **Production URL:** `https://mealplanner.milehighdataviz.com`
- **GCP Project:** `meal-planning-app-507921` (`us-central1`)
- **Cloud Run Service:** `meal-planning-app`
- **Artifact Registry:** `us-central1-docker.pkg.dev/meal-planning-app-507921/meal-planning-app`
- **Runtime Service Account:** `meal-planner-runtime@meal-planning-app-507921.iam.gserviceaccount.com`
- **Deployment Tier:** Tier B (`.\deploy.ps1` / `./deploy.sh`) during Phases 1–4; upgrading to Tier A GitHub Actions CI/CD in Phase 5.

---

## 1. One-Time GCP Infrastructure Bootstrap

Run once before your first Secret-Manager-backed deployment:

```powershell
.\scripts\setup-gcp-infra.ps1
```

This idempotent script:
1. Enables Cloud Run, Artifact Registry, Cloud Build, Cloud Firestore, Secret Manager, IAM, Calendar, Docs, and Drive APIs.
2. Creates the **Cloud Firestore (Native Mode)** database in `us-central1` (stores `users/{uid}` profile metadata, login tracking, and AES-256-GCM encrypted BYOK AI keys).
3. Creates the **Artifact Registry** Docker repository (`meal-planning-app`), retiring deprecated `gcr.io`.
4. Creates the least-privilege runtime service account `meal-planner-runtime@meal-planning-app-507921.iam.gserviceaccount.com` with ONLY:
   - `roles/datastore.user`
   - `roles/secretmanager.secretAccessor`
   - `roles/logging.logWriter`
5. Creates and populates the 4 Secret Manager secrets (reading from local `.env` or generating fresh 32-byte random hex keys for `session-secret` and `encryption-key`):
   - `google-oauth-client-secret` → mounted as `GOOGLE_CLIENT_SECRET`
   - `session-secret` → mounted as `SESSION_SECRET`
   - `encryption-key` → mounted as `ENCRYPTION_KEY`
   - `gemini-starter-api-key` → mounted as `GEMINI_API_KEY`

---

## 2. Standard Tier B Release Procedure

```powershell
# Windows PowerShell
.\deploy.ps1

# macOS / Linux Bash
./deploy.sh
```

What the script automates:
1. **Pre-deploy Quality Gate:** Runs `pytest -v` locally and aborts on any failure.
2. **Version Increment:** Bumps `APP_VERSION` in `config.py`.
3. **Non-Secret Env Allowlist:** Passes only non-secret configuration (`APP_ENV=production`, `DATA_STORE=firestore`, `STORAGE_MODE=drive`, `GOOGLE_CLIENT_ID`, `PRIVACY_POLICY_URL`, `TERMS_URL`, etc.) via `--set-env-vars`. **Secrets are never passed via `--set-env-vars`.**
4. **Secret Manager Mount:** Mounts all 4 runtime secrets via `--set-secrets`.
5. **Build & Deploy:** Submits container build to Artifact Registry (`us-central1-docker.pkg.dev/.../app:<version>`) and deploys to Cloud Run under `meal-planner-runtime`.
6. **Live Smoke Test:** Calls `GET <ServiceUrl>/api/health` and verifies `{ "status": "ok" }`.

---

## 3. Post-Deploy Production Verification Checklist

- [ ] `GET https://mealplanner.milehighdataviz.com/api/health` returns `200 OK` with `"appEnv": "production"`.
- [ ] `GET https://mealplanner.milehighdataviz.com/palette-tester` returns `404`.
- [ ] `GET https://mealplanner.milehighdataviz.com/static/palette_tester.html` returns `404`.
- [ ] Floating Palette Inspector button and amber `DEV PORTAL` banner are **absent**.
- [ ] Google Sign-In completes cleanly, creates/updates `users/{uid}` in Firestore, and emits `[NEW_USER_ALERT]` for brand-new accounts.
- [ ] In **Profile & Settings**: save Display Name, test/save a personal AI key, download `Export My Data` JSON (verify no secrets present), and verify `Delete My Account` works on a test account.

---

## 4. Instant Rollback

If a production revision exhibits an issue:
1. Open **GCP Console → Cloud Run → `meal-planning-app` → Revisions**.
2. Select the previous healthy revision and route **100% traffic** to it (completes in seconds).

---

## 5. Website Privacy Policy Update (`website/public/privacy-policy.html`)

Before deploying Multi-Provider BYOK and Firestore profile metadata to production, update the **Meal Planning Assistant** section of `www.milehighdataviz.com` (`privacy-policy.html`) with:

- **Google OAuth Scopes Used:** `openid`, `userinfo.email`, `userinfo.profile`, `calendar`, and `drive.file` (app-created files only).
- **Data Storage:** Recipes, meal plans, ratings, and preferences are stored in your private Google Drive (`Automated_Meal_Planner_DB.json`). Your display profile metadata, login timestamps, and optional personal AI API key (encrypted at rest using AES-256-GCM) are stored in an isolated per-user record in Google Cloud Firestore.
- **Multi-Provider BYOK AI:** You may use the rate-limited shared Google Gemini starter key or supply your own API key from **Google Gemini**, **OpenAI**, or **Anthropic**. Only culinary planning inputs (dietary constraints, allergies, diner count, and requested dishes) are transmitted to your selected provider.
- **Export & Deletion:** You can download a complete JSON archive of your data (**Export My Data**) or permanently delete your account, encrypted API key, and Drive database (**Delete My Account**) at any time from **Profile & Settings**.

---

## 6. Tier A CI/CD Setup (Phase 5 — Dev Portal → `APPROVE` → Prod)

Once `.\scripts\setup-gcp-infra.ps1` has completed, enable keyless GitHub Actions CI/CD:

1. **Provision Workload Identity Federation & `github-deployer` SA:**
   ```powershell
   .\scripts\setup-gcp-cicd.ps1 -GitHubRepo "philperrin/<your-repo-name>"
   ```
2. **Add GitHub Repository Secrets & Variables** printed by the script (`GCP_WORKLOAD_IDENTITY_PROVIDER`, `GCP_DEPLOYER_SERVICE_ACCOUNT`, `GCP_RUNTIME_SERVICE_ACCOUNT`, `GOOGLE_CLIENT_ID`, `DEV_APP_ORIGIN`, `PROD_APP_ORIGIN`, `DEV_GOOGLE_REDIRECT_URI`, `PROD_GOOGLE_REDIRECT_URI`).
3. **Add Dev Redirect URI & DNS:**
   - In Google Auth Platform (same project `meal-planning-app-507921`), add Authorized Redirect URI: `https://dev-mealplanner.milehighdataviz.com/auth/callback`.
   - In Squarespace DNS, add `CNAME` `dev-mealplanner` → `ghs.googlehosted.com` and map `dev-mealplanner.milehighdataviz.com` to Cloud Run service `meal-planning-app-dev`.
4. **Release Workflow:**
   - Pull requests run `.github/workflows/ci.yml` (`build`, `typecheck`, `test`, Docker check).
   - Pushing to `main` runs `.github/workflows/deploy-dev.yml`, publishing an immutable SHA-pinned Node 24 container digest to `meal-planning-app-dev` (`dev_users` collection).
   - After reviewing on `https://dev-mealplanner.milehighdataviz.com`, run **Actions → CD — Promote Dev to Production** and type **`APPROVE`** to promote the exact tested digest to `meal-planning-app` (`users` collection).

> **Zero-Downtime User Migration:** Existing users' `Automated_Meal_Planner_DB.json` recipes, preferences, and active meal plans are imported automatically and non-destructively into Cloud Firestore on their first login after cutover, while keeping their original Drive file intact as backup. And any BYOK keys encrypted in Phase 2 decrypt seamlessly via the identical `v1:` AES-256-GCM wire format.
