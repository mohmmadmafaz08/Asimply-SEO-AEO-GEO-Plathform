# 0002 — Background analysis runs with Inngest and a transactional outbox

Date: 2026-11-29. Status: accepted.

## Decision

- Analysis runs are rows in `analysis_runs` with a persisted `status` and `stage`. The UI reads them from the
  database (polling while active), so progress survives refresh, navigation and sign-in again.
- Allowed transitions live in one place: `app_private.analysis_transition_allowed`, enforced by
  `transition_analysis_run`. Same-state transitions are no-ops so retried steps are safe.
- Delivery to Inngest uses a transactional outbox (`analysis_dispatch_outbox`) written with the run. A cron
  function reconciles undelivered rows; `fail_stale_analysis_runs` ends runs that cannot finish.
- The worker (`analysis-run`) runs in a Supabase Edge Function served with `inngest/edge`. Requests must carry a
  valid Inngest signature; the gateway JWT check is off for that function only.
- Pages are keyed by (run, url), findings are replaced per page, provider usage is keyed per request attempt.
  A saved page is reused on retry, so a successful Firecrawl request is not repeated.
- Firecrawl credits are stored only when the API response reports them; otherwise `credits_used` is NULL.
  Request counts are always stored. Limits are enforced in `create_analysis_run`.
- Findings come from deterministic, versioned rules (`_shared/analysis/rules.ts`); no scores.
- Composite foreign keys keep runs, pages, findings and usage on the same (project, organization) pair.

## Consequences

- `start-analysis` no longer returns homepage data synchronously; it returns the run (`202`, or `200` when an
  active run is recovered).
- Without Inngest keys the system refuses to queue runs instead of leaving them stuck.
