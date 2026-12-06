# M5 implementation brief: advanced SEO intelligence

Status: **in progress** (2026-12-06). No service has been bought, and no DataForSEO request has been made.

**Update 2026-12-06: scope changed.** M5 was re-scoped to SEO Intelligence built on Google Search Console, which is
measured data and free. That part is built for local development: `docs/architecture/m5-seo-intelligence.md` and
ADR 0006. The DataForSEO part of this brief (adapter below, 5.0 spike, SERP and competitor data) is unchanged and
still waits for an account and a spend cap. The adapter is not used by the SEO Intelligence screens.

Built so far: the provider adapter, which needs no account (`supabase/functions/_shared/dataforseo/`).
- **Configuration.** Credentials come from `DATAFORSEO_LOGIN` and `DATAFORSEO_PASSWORD` (Basic auth); without them
  the adapter reports "not configured" and makes no network call. `DATAFORSEO_API_URL` selects production
  (default), `sandbox` (free dummy data, needs a registered account), or a local fake.
- **Responses.** Every envelope is validated with zod. Body `status_code` values are classified from the documented
  list (20000 ok; `appendix/errors`).
- **Retries and limits.** Retries happen only for refusals that cannot have been billed: rate limit 40202/40209 and
  HTTP 500, at most 2 attempts. Timeouts and network errors are never retried. A 130 s timeout and an 8 MB
  response cap apply.
- **Connection test.** `account()` calls `GET appendix/user_data`, which is free and returns the balance only.
- **Tests:** `tests/dataforseo.test.ts`.

Next, without an account: 5.1 migrations (usage, budget, keyword tables), the connection-test endpoint and the
"not configured" screen. The 5.0 spike (real response shapes and costs) still needs an account and a spend cap.

## Goal

Turn M4's site facts (pages, findings, link graph, comparison) into keyword-level SEO intelligence:
- which searches a verified site could serve;
- what intent is behind them;
- who ranks for them today;
- a ranked list of concrete, evidence-backed recommendations the user can act on.

## Scope

1. **DataForSEO integration.** A single server-side provider adapter, modelled on the Firecrawl adapter:
   - zod-validated responses;
   - usage rows per request (`provider_usage`, provider `dataforseo`, cost as reported);
   - bounded retries and timeouts;
   - organization budgets enforced in the database, like `AL002`.
   Credentials (login and password, basic auth) live only in function environment variables.
2. **Keyword research.**
   - Seeds come from the business context (products, services, locations), page titles and headings, never from
     unvalidated AI output.
   - Results: keyword ideas, search volume, difficulty and CPC where the API reports them, per location and language.
   - Stored as provider observations with date, location, language and source endpoint.
3. **Search intent.** Classification (informational, navigational, commercial, transactional) as reported by the
   provider, labelled with its source. Any of our own classification is a separate, labelled column.
4. **SERP intelligence.**
   - On demand, for a bounded keyword set: the top organic results and SERP features, with the verified site's own
     position if present.
   - Snapshots are dated; we never claim a ranking we did not observe.
5. **Actionable recommendations.**
   - Deterministic rules join keywords, SERP observations and M4 page data, for example:
     - a page targets a keyword but its title or H1 lacks it;
     - no page matches a commercial-intent keyword with volume;
     - a competitor URL type dominates a SERP;
     - an internal-link gap exists.
   - Each recommendation carries its evidence, a confidence basis and an approval-gated next step (task model in
     `CLAUDE.md`).
   - No promises of rankings, snippets or traffic.

## Out of scope for M5

- GA4 (measured data; separate module). Search Console was moved into M5 on 2026-12-06 (see the status above).
- AI-visibility estimates.
- Automatic content generation and publishing.
- Competitor crawling (needs a separate approval of the "verified domains only" rule).

## Architecture (reuse first)

- **Background work.**
  - Inngest functions in the existing worker: `seo/keywords.requested`, `seo/serp.requested`.
  - Each is idempotent with a run row, like `analysis_runs`: status, stage, partial, error code.
  - Cancellation and reconciliation as in M4.3.
- **Tables** (new migrations only):
  - `seo_runs`, `seo_keywords` (per run, location and language), `seo_serp_snapshots` and `seo_serp_results`,
    `seo_recommendations`.
  - RLS on all of them, column-level grants, masked display columns for third-party URLs where needed (ADR 0005),
    inventory entries in `audit_privileges_test.sql`, and cross-tenant pgTAP tests.
- **Reads** use server-side RPCs with cursor pages and exact counts, as in M4.6. There are no browser bulk reads and
  no `security definer` read functions.
- **UI:** an "SEO Intelligence" section with loading, empty, error, not-configured and populated states. Provider
  data shows its date, location and source. Until the adapter has a working connection test, the screen says
  "not configured".

## Cost controls

- A per-organization monthly DataForSEO budget, counted in requests and reported cost, plus per-run caps on keyword
  count and SERP queries.
- Reservations are made before requests and released on completion, as in M4.3.
- A spike first: a few live calls per endpoint, recorded and replayed as fixtures, so development and CI use zero
  credits (the M4.0 pattern).
- Prices, endpoint names and response fields are to be confirmed against current DataForSEO documentation in the
  spike. Nothing in this brief assumes them.

## Phases

| Phase | Content | Exit |
|---|---|---|
| 5.0 | Spike: account (approval), 1–3 calls per endpoint (keyword ideas, search volume, search intent, SERP organic), recorded | Facts on fields, limits and real cost |
| 5.1 | Migrations, RLS, grants, pgTAP; adapter with budget reservation; connection test | pgTAP and adapter tests, zero credits |
| 5.2 | Keyword research and intent runs (Inngest), read RPCs | Fixture integration |
| 5.3 | SERP snapshots for a bounded keyword set; own-position detection | Fixture integration |
| 5.4 | Recommendation rules (deterministic, tests first) joining M4 pages and findings | Rule tests with expected outputs |
| 5.5 | UI: keywords, intent, SERP view, recommendations; all states; E2E for 3 viewports | E2E and layout |
| 5.6 | Live validation on the team site within an approved budget | Report |

## Acceptance (summary)

- Every number shown comes from a stored provider response, with date and source.
- Budgets are refused on the server.
- One organization cannot read another's keywords, SERPs or recommendations.
- Recommendations cite their evidence, and none promises an outcome.
- Lint, typecheck, unit, pgTAP, E2E and build pass.

## Decisions needed before 5.0

1. A DataForSEO account and a spend cap for the spike and for development.
2. Default locations and languages (from the business context or chosen per project).
3. Per-plan keyword and SERP limits, to set the database defaults.
