# Signed-in validation status

Automated signed-in checks are set up in `docs/testing/authenticated-e2e.md` (Clerk testing token + sign-in
token, dedicated test user, read-only guard, synthetic fixtures for positive findings, desktop/tablet/mobile,
light and dark). They are **skipped** until `.env.e2e.local` (or CI secrets) provides the test user.

Status is recorded per run in the delivery report. Do not mark signed-in checks as passed unless the
`signed-in-*` Playwright projects actually ran.

## Manual checks still worth doing once

- Keyboard: tab through the sidebar, switchers, audit tabs, filter chips and drawers with a visible focus ring.
- Screen reader spot check of the audit tabs and the finding drawer.
