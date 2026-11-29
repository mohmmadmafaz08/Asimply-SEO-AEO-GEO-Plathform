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

- Every signed-in test is **read-only**: `useSignedInWorkspace()` aborts any non-GET request to the database API and
  any call to `start-analysis`, `create-verification` or `verify-site`, and fails the test if one is attempted.
- Interaction tests with positive findings use **synthetic fixtures** served to the browser by Playwright route
  interception (`fixture-routes.ts`). Nothing is written to Supabase; app code is unchanged.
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
3. **Give it read-only access** (adds one `viewer` membership row; the Supabase CLI asks you to confirm):
   ```bash
   npm run test:e2e:user -- --grant-viewer
   ```
   Undo at any time in the Supabase SQL editor:
   `delete from public.organization_members where user_id = '<clerk test user id>';`
4. **Check everything** (prints no secret values):
   ```bash
   npm run test:e2e:preflight
   ```

Manual alternative to steps 2–3: create the user in Clerk Dashboard → Users (email
`asimply-e2e+clerk_test@example.com`, no MFA), then run in the Supabase SQL editor:

```sql
insert into public.organization_members (organization_id, user_id, role)
select p.organization_id, '<clerk test user id>', 'viewer'
from public.projects p where p.id = 'e31d67be-7c89-468f-a97c-7eeefba15a3b'
on conflict (organization_id, user_id) do nothing;
```
## Run

```bash
npm run test:e2e:preflight                        # configuration check
npm run test:e2e                                  # everything: signed-out, layout, signed-in
npx playwright test --project=signed-in-desktop   # one signed-in viewport
E2E_SCREENSHOTS=./test-results/shots npx playwright test --project=signed-in-mobile  # with screenshots
```

PowerShell: `$env:E2E_SCREENSHOTS = "test-results\shots"; npx playwright test --project=signed-in-mobile`.

Playwright builds the app (`vite build`) and serves the production bundle with `vite preview` on port 4173, so
tests exercise what users get. If a server is already running on 4173 it is reused; stop it if it is a dev
server, or rebuild after changing code. Signed-in projects allow 10 s for each expectation because their screens
load in dependent steps from the remote Supabase project.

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
