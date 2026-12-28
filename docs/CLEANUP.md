# Meal Planning Assistant — Tech Debt & Cloud Hygiene Checklist

Review quarterly or at major phase transitions per `04-DEVELOPMENT-LIFECYCLE.md`.

## Cloud Hygiene (`meal-planning-app-507921`)
- [ ] **Retire Legacy `gcr.io` Images:** Once the first Artifact Registry deploy (`us-central1-docker.pkg.dev/meal-planning-app-507921/meal-planning-app`) is verified in production, delete legacy `gcr.io/meal-planning-app-507921/meal-planning-app` images and the legacy GCR bucket to stop storage charges.
- [ ] **Artifact Registry Retention Policy:** Configure a cleanup policy keeping the latest 5–10 tagged container images and deleting untagged/old digests >30 days old.
- [ ] **Retire Legacy GCS User Registry Bucket:** Once Firestore `users/{uid}` has been running cleanly in production (and any historical emails from `gs://meal-planning-app-507921-user-registry/users_registry.json` are backed up if desired), remove `core/user_registry.py`, `tests/test_user_registry.py`, and the GCS bucket.
- [ ] **Secret Manager Hygiene:** Disable/destroy superseded secret versions after any key rotation (`session-secret`, `google-oauth-client-secret`, `gemini-starter-api-key`). *(Warning: rotating `encryption-key` requires re-encrypting stored `users/{uid}.aiConfig.encryptedApiKey` values first!)*

## Repository Hygiene
- [ ] **Remove Legacy `/palette-tester` Template:** Delete `templates/palette_tester.html` and the `/palette-tester` route once comfortable with the inline dev-only `static/js/palette_inspector.js` drawer.
- [ ] **Remove Legacy `/api/settings/api-key` & `GET /auth/logout` Routes:** Safe to remove after Phase 4 deployment confirms all active browsers have refreshed to the Phase 3 JS bundle using `/api/profile/ai-key` and `POST /api/auth/logout`.
- [ ] **Archive Legacy `spec/` Folder:** After Phase 5 completes, archive `spec/cloud_run_refactoring_spec.md` and `spec/history_features_spec.md` (with `docs/SPEC.md` remaining the single source of truth).
