# Meal Planning Assistant — Roadmap & V2 Backlog

## Next Scheduled Program Milestone

### Phase 5 — Canonical Stack Rebuild & Tier A CI/CD Cutover *(Specified in `docs/SPEC.md` §5.5)*
- **5A — Monorepo & Backend Port:** Scaffold `shared/` (Zod), `server/` (Node 24 + Express + TS), `client/` (React 19 + TS + Vite + Tailwind v4), reusing the exact Phase 2 Firestore `users/{uid}` schema, `v1:` AES-256-GCM ciphertext format, Secret Manager secrets, and verified OAuth Client ID + `/auth/callback`.
- **5B — Non-Destructive Drive → Firestore Recipe Migration:** First-login idempotent import of `Automated_Meal_Planner_DB.json` into `users/{uid}/recipes/*` and `users/{uid}/mealPlans/*` while preserving the original Drive file as backup (`driveMigratedAt`).
- **5C — React 19 SPA Port:** Shared MHDV `AppShell`, `LocalhostPaletteEditor`, `ProfilePage`, `PlannerPage` (including Offline Grocery Mode), `HistoryPage`, and `PreferencesPage`.
- **5D — Tier A CI/CD:** GitHub Actions + Workload Identity Federation (`ci.yml`, `deploy-dev.yml`, `promote-prod.yml`) with `dev-mealplanner.milehighdataviz.com` (`dev_users`) → manual `APPROVE` → `mealplanner.milehighdataviz.com`.

---

## Post-Modernization Product Features (V2 Backlog)

- **Stripe 1-Year Premium Pass (`docs/PREMIUM_TIER_ARCHITECTURE.md`):** Unblocked immediately by Phase 2 Firestore `users/{uid}`.
- **Incremental / Opt-In Google Workspace OAuth Scopes:** Once Phase 5 moves recipes off Drive into Firestore, allow Tier 1 (`openid email profile`) default sign-in with opt-in Calendar/Docs authorization.
- **Intentional Leftover Engine ("Cook Once, Eat Twice"):** Pair batch-cooked proteins across consecutive dinners.
- **Print-Friendly Kitchen Cards (`@media print`):** One-page clean recipe printing directly from Planner and History.
- **Custom Grocery Aisle Ordering:** Drag-and-drop the 5 store departments to match a user's local supermarket layout.
