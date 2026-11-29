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

## One-time setup

1. **Clerk (development instance used by the app)**
   - Dashboard → Users → Create user. Use a test address, e.g. `asimply-e2e+clerk_test@example.com`
     (`+clerk_test` addresses never receive email in development instances).
   - Do not enable MFA for this user (sign-in tokens do not satisfy MFA).
   - Copy the user's ID (`user_…`) and the instance's **Secret key** (Dashboard → API keys).
   - Do not use a personal account or a production instance.

2. **Workspace access** (run once in the Supabase SQL editor; this is a deliberate data change you make):

   ```sql
   -- Read-only access for the dedicated test user to the organization that owns the E2E project.
   insert into public.organization_members (organization_id, user_id, role)
   select p.organization_id, '<clerk test user id>', 'viewer'
   from public.projects p
   where p.id = '<E2E project id>'
   on conflict (organization_id, user_id) do nothing;
   ```

   Remove it later with:

   ```sql
   delete from public.organization_members where user_id = '<clerk test user id>';
   ```

3. **Local variables**: copy `.env.e2e.example` to `.env.e2e.local` and fill in `CLERK_SECRET_KEY`,
   `E2E_CLERK_USER_EMAIL` and `E2E_PROJECT_ID` (optionally the second and foreign project IDs).
   `.env.e2e.local` is ignored by git (`.env*`). Never paste these values into issues, chats or logs.

## Run

```bash
npm run test:e2e                                  # everything: signed-out, layout, signed-in
npx playwright test --project=signed-in-desktop   # one signed-in viewport
E2E_SCREENSHOTS=./test-results/shots npx playwright test --project=signed-in-mobile  # with screenshots
```

PowerShell: `$env:E2E_SCREENSHOTS = "test-results\shots"; npx playwright test --project=signed-in-mobile`.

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
