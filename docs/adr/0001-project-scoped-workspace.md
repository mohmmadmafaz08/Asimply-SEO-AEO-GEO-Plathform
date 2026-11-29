# 0001 — Project-scoped workspace URLs and derived onboarding progress

Date: 2026-11-29. Status: accepted.

## Context

The workspace kept the active organization and project in `localStorage` and used flat routes such as `/app/overview`. Refresh, browser back, deep links and project switching could disagree about which project was shown. Onboarding chose its step from a `?step=` parameter. Module pages read client-side state or `src/mocks/demoData.ts`, so they could show sample scores and "connected" integrations that did not exist.

## Decision

- Every workspace page lives under `/app/p/:projectId/...`. The URL is the source of truth; `localStorage` only remembers the last selection for `/app`.
- `ProjectWorkspace` resolves `:projectId` against the projects the user can read under RLS. An unknown ID and another tenant's ID give the same "not available" state. RLS still enforces access on every query.
- Onboarding progress is derived from persisted state only (`src/features/workspace/progress.ts`). Verification requires `verification_status = 'verified'` and `verified_at`. Configured projects never see onboarding again.
- Demo mode, `src/mocks`, and the mock-backed module APIs and views are removed. Unbuilt modules show "Not available yet" with no figures.
- Homepage extraction stays synchronous and session-only until persisted analysis runs exist (M2, Inngest).
- Team, Billing, Integrations and Audit log are Settings tabs.

## Consequences

- Old `/app/<section>` links redirect into the current project.
- "Skip for now" on verification is removed: the workspace requires a verified project.
- Team can list only the signed-in user's membership, because RLS on `organization_members` returns only the user's own rows. Listing teammates needs a new policy.
