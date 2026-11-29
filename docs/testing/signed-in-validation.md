# Signed-in E2E and visual validation (not yet run)

Status: **pending**. These checks have not been executed. Do not report them as passed.

## Why they are pending

`tests/e2e/workspace-navigation.spec.ts` (6 tests × desktop and mobile = 12 runs) needs a real Clerk session.
The suite skips itself unless both variables are set:

| Variable | Value |
|---|---|
| `E2E_CLERK_EMAIL` | Email of a dedicated Clerk test user (development instance) |
| `E2E_CLERK_PASSWORD` | That user's password |

The test user must own an organization with at least one **verified** project that has **saved business context**.
Never commit these values. If Clerk bot protection blocks automated sign-in, add `@clerk/testing` and a testing token
(requires the Clerk secret key in the test environment only).

Run: `npm run test:e2e`

## What the signed-in suite covers

- Returning user lands on `/app/p/:projectId/overview` with all 11 sidebar sections and an active state.
- Section navigation, breadcrumbs, browser back and forward.
- Deep link and refresh on `/settings/business-context`, settings tab history.
- Legacy URLs (`/app/team`, `/app/autopilot`) redirect into the project.
- An inaccessible project ID shows "Website project not available".
- `/onboarding?project=<configured id>` redirects to the workspace.
- A completed analysis shows all five stages done, "Analysis completed successfully", pages analysed, issues
  detected and "Run again", after refresh, navigation and signing out and in again (needs at least one succeeded run).

`tests/e2e/website-audit.spec.ts` (6 tests × 2 viewports) also needs the test user's project to have at least two
succeeded analysis runs. It covers: Overview → Website Audit, refresh, page inspection (metadata, headings, link
counts), zero-findings wording, selecting a previous run and returning to the latest, a foreign run ID, and no
horizontal overflow on mobile. It never starts an analysis.

## Manual visual checks (also pending)

Check signed in, in light and dark mode, at 1440 px (desktop), 820 px (tablet) and 390 px (mobile):

- Sidebar collapse on desktop; drawer on tablet and mobile closes after navigation.
- Top bar: organization switcher, project switcher, search, notifications, theme, account menu fit without overlap.
- Overview, a "Not available yet" module, Competitors, every Settings tab.
- Website Audit: all four tabs, the finding and page drawers, filters on mobile, the history table scrolling
  horizontally inside its frame, light and dark severity swatches.
- Onboarding steps for a new organization and a new website.
- Keyboard: tab through sidebar, switchers and settings navigation with a visible focus ring.
