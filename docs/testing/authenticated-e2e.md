# Signed-in E2E tests (Clerk + Playwright)

The signed-in specs in `tests/e2e/authenticated/` run in the complete workspace (sidebar, top bar, drawers) on
desktop, tablet and mobile. They use Clerk's supported testing tools (`@clerk/testing`):

- `clerkSetup()` gets a **Testing Token** so automated runs are not blocked by bot protection.
- `clerk.signIn({ page, emailAddress })` signs the test user in with a server-side **sign-in token**. No password
  is created, stored or typed.
- The session is saved to `playwright/.clerk/user.json` (git-ignored) by the `clerk-setup` project and reused.

Without the variables below, the setup steps and every signed-in spec are **skipped** with a reason. They never
pass by default.

## Safety

- Every signed-in test is **read-only**: `useSignedInWorkspace()` aborts any non-GET request to the database API
  (except POSTs to the named read-only audit functions `rpc/audit_*`, which only read) and any call to
  `start-analysis`, `create-verification` or `verify-site`, and fails the test if one is attempted.
- Interaction tests with positive findings use **synthetic fixtures** served to the browser by Playwright route
  interception (`fixture-routes.ts`): run reads, and the audit RPCs answered by the fixture double
  `tests/fixtures/audit-rpc.ts`. Nothing is written to Supabase; app code is unchanged. Server-side filtering,
  cursors and counts are tested against the database (pgTAP) and by the real-data spec, which also asserts that the
  browser never reads the findings or pages tables directly and that every audit list response is at most one page.
- The test user should be a **viewer**: the database then refuses writes and analysis starts even if a test misbehaves.

## One-time setup (about 3 minutes)

Run everything from the repository root (the folder containing `package.json`).
`.env.e2e.local` already exists with the test email and project ID filled in; only the secret key is missing.

1. **Add the Clerk development secret key** (never paste it into chat or a commit):
   Clerk Dashboard → select the app's **Development** instance → **API keys** → copy the **Secret key**
   (it starts with `sk_test_`). Open `.env.e2e.local` in your editor and set `CLERK_SECRET_KEY=` to it. Save.
2. **Create or reuse the test user** (development instance only; refuses `sk_live_` keys; no password is created):
   ```bash
   npm run test:e2e:user
   ```
3. **Start the isolated database** (ADR 0004: signed-in E2E never uses the hosted project). Docker Desktop must
   be running. `supabase/config.toml` makes the local stack trust the Clerk development instance.
   ```bash
   supabase start
   npm run test:e2e:db -- export   # read-only copy of E2E_PROJECT_ID's organization -> playwright/.local/ (git-ignored)
   npm run test:e2e:db -- load     # into the local stack; the test user becomes a viewer there
   ```
   The copy holds that organization's real analysis rows; owner identities are replaced by a local placeholder.
   The test user must hold no membership in the hosted project. The former `--grant-viewer` option wrote one
   there; it is now refused.
4. **Check everything** (prints no secret values). The membership and data checks query the **local** stack
   (`supabase db query` without `--linked`), so it must be running:
   ```bash
   npm run test:e2e:preflight
   ```
## Run

```bash
npm run test:e2e:preflight                        # configuration check
npm run test:e2e                                  # everything: signed-out, layout, signed-in
npx playwright test --project=signed-in-desktop   # one signed-in viewport
E2E_SCREENSHOTS=./test-results/shots npx playwright test --project=signed-in-mobile  # with screenshots
```

PowerShell: `$env:E2E_SCREENSHOTS = "test-results\shots"; npx playwright test --project=signed-in-mobile`.

Playwright builds the app (`vite build`) against the **local** Supabase stack (URL and publishable key read from
`supabase status`) and serves it with `vite preview` on port 4173. It refuses to start when the local stack is
not running, and never reuses an existing server. Signed-in projects allow 10 s for each expectation because their
screens load in dependent steps.

Intermittent timeouts (investigated 2026-11-30): with 6 workers on a 7.4 GB laptop running the Docker stack,
local PostgREST requests slowed from 30-100 ms to 2-3 s (memory pressure), so dependent screens missed their 10 s
expectations. A second cause made some tests fail in 0 ms: every worker re-evaluated the config and ran
`supabase status` concurrently. The config now resolves the local stack once and runs 3 workers locally; timeouts
and retries are unchanged. If failures return, check request times in the trace before changing anything.

Signed-in specs are skipped only when the credentials above are missing. If credentials are set but the
`clerk-setup` project could not sign in, every signed-in test fails with that reason instead of being skipped.

## CI

Store `CLERK_SECRET_KEY`, `E2E_CLERK_USER_EMAIL` and `E2E_PROJECT_ID` as encrypted secrets and expose them as
environment variables to the Playwright step. `playwright/.clerk/` is created at run time; do not cache or upload it.

## What runs

| Spec | Covers |
|---|---|
| `workspace.spec.ts` | landing, 11 sections and active state, breadcrumbs, back/forward, deep link and refresh, legacy URLs, project switching, foreign project, onboarding not repeated, sign out and back in (fresh session) |
| `audit-real-data.spec.ts` | Overview → audit link, all four tabs by clicking, page drawer (metadata, headings, link counts, back/forward/Escape), honest zero-findings text, historical run → refresh → tab change → back → Return to latest, foreign run ID |
| `audit-fixtures.spec.ts` | typing search, severity/category chips, sort, reset, URL updates, empty-filter reset, finding drawer (evidence, recommendation, Escape, back), page → finding, active and failed states, Overview severity summary |
| `layout.spec.ts` | light and dark: no page-level horizontal overflow on Overview, every audit tab and the page drawer, in each viewport project |
| `editor.spec.ts` | what an editor or owner can do: generate, ask the Copilot, edit, save and dismiss suggestions, save a brief, manage tasks, verify a website. The role and the backend are simulated in the browser (`editor-routes.ts`); nothing is written |
| `design-review.spec.ts` | every workspace route at eight widths and on a short laptop: no sideways scroll, no console error. Sets its own viewports, so it is skipped on tablet and mobile. `DESIGN_SHOTS=<dir>` saves screenshots |
| `design-interactions.spec.ts` | command palette by keyboard, Settings sections, dark theme before the app starts (desktop project only) |
