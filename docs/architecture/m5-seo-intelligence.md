# M5: SEO Intelligence (Google Search Console, keywords, opportunities)

Status (2026-12-10): **COMPLETE FOR LOCAL DEVELOPMENT, LIVE VALIDATED.** Every live acceptance check passed against
real Google on the local stack (§13). **Not production-ready**: the release gates in §11 remain open.
Decision record: `docs/adr/0006-search-console-integration.md`. The DataForSEO adapter from the brief
(`m5-brief.md`) exists but is unused; no DataForSEO account, request or spend.

## 1. What it does

For a verified project:

- **Connection.** Connects Google Search Console with a read-only Google OAuth grant. This is separate from Clerk
  sign-in. The user picks a property that matches the verified website.
- **Data.** Synchronizes final daily data:
  - property totals;
  - query, page, country, device and query+page rows for web search;
  - totals only for image, video and news.
- **Analysis.** Derives:
  - rule-based search intent;
  - content keyword candidates from the latest Website Audit;
  - deterministic, versioned recommendations.
- **Display.** Shows all of it in five tabs: Overview, Search Performance, Keywords, Pages, Opportunities.

## 2. Data model (migrations `20261217090000`–`20261217090300`)

| Table | Holds | Browser (`authenticated`) |
|---|---|---|
| `gsc_connections` | one per project: status (`authorized`, `active`, `reauth_required`, `disconnected`), property, encrypted refresh token | allowlisted columns; never `refresh_token_ciphertext`, `refresh_token_nonce`, `key_version`, `granted_scope`, `connected_by` |
| `gsc_oauth_states` | pending authorizations (hashed state, PKCE verifier, 10 min) | nothing (no policy, no grant) |
| `gsc_sync_runs` | synchronization runs | allowlisted columns |
| `gsc_daily_totals` | property totals per day and search type | allowlisted columns |
| `gsc_dimension_daily` | rows per day and dimension | `key_display` / `key2_display` (page URLs masked); never `key` / `key2` |
| `gsc_fetched_days` | which day and dimension set was fetched, row count, truncation | allowlisted columns |
| `seo_saved_keywords` | keywords saved by the team, with tags | select; insert (editors, own `created_by`); update of `tags` only; delete (editors) |
| `seo_keyword_intents` | intent and its signals per keyword (`intent-v1`) | allowlisted columns |
| `seo_content_candidates` | phrases from titles, descriptions and headings (`content-v1`) | allowlisted columns |
| `seo_recommendations` | recommendations with a stable fingerprint | `subject_page_display`, `evidence_display` (masked); never `subject_page` / `evidence` |
| `seo_insight_state` | the last generation: versions, period, audit run | allowlisted columns |

Every table has forced RLS keyed on organization membership. Writes other than saved keywords happen only through
service-role functions:
- `seo_consume_oauth_state`;
- `seo_create_sync_run` (at most 12 runs per project per 24 h, `SL001`);
- `seo_disconnect`;
- `seo_select_property`;
- `seo_store_insights`, `seo_engine_inputs`, `seo_audit_inputs`.

Reads go through security-invoker RPCs with keyset cursors and exact totals:
- `seo_status`, `seo_performance`, `seo_rows`, `seo_query`;
- `seo_pages`, `seo_page`;
- `seo_candidates`, `seo_saved_keywords_list`;
- `seo_recommendation_list`, `seo_recommendation`.

Another tenant's project answers `not_found`. All of these objects are in `audit_privileges_test.sql`.

**Property switch.** `seo_select_property` switches property atomically. Choosing a different property:
- fails any active run;
- deletes the old property's observations, intents, Search Console recommendations and insight state.

A project's data therefore never mixes two properties. Reconnecting keeps the previous property.

## 3. OAuth (Edge Function `search-console`, `verify_jwt = false`, Clerk JWT verified in code)

Actions form a strict zod union: `config`, `start`, `callback`, `properties`, `select`, `sync`, `disconnect`,
`refresh_insights`. Every project action:
- requires an owner, admin or editor role, re-checked on the server;
- treats a non-member as 404.

**`start`**
- Needs a verified, unarchived project.
- Creates a 32-byte random state (only its SHA-256 is stored) and a PKCE verifier (S256, 48 bytes).
- The state is bound to the user and project and expires after 10 minutes.
- Scope: `webmasters.readonly` only, with `access_type=offline` and `prompt=consent`.

**`callback`**
- Consumes the state once: it is deleted whether it is valid or not.
- Re-checks the user and their role.
- Exchanges the code.
- Requires exactly the read-only scope and a refresh token.
- Encrypts the refresh token: AES-256-GCM, a fresh 12-byte nonce, additional data bound to the connection ID, key
  from `INTEGRATION_ENCRYPTION_KEY`.
- On any failure it revokes the new grant at Google.

**Redirect URI.** There is one configured redirect URI, never taken from a request. It must be https, or http on
localhost.

**Error handling**
- Codes and tokens are never logged; logs are structured JSON with codes only.
- `invalid_grant` marks the connection `reauth_required` and clears the token.
- `invalid_client` / `unauthorized_client` is a server misconfiguration and never a revocation.

**`disconnect`**
- Clears the token and revokes it at Google (best effort).
- Optionally deletes the collected data. Only owners and admins can delete data.

**Frontend callback.** The route `/app/integrations/google/callback`:
- reads `code`, `state` and `error` once;
- removes them from the address bar and history;
- posts them to `callback`;
- opens the project's SEO page.

## 4. Synchronization (Inngest `seo-gsc-sync`, event `seo/gsc.sync.requested`)

- **Concurrency and idempotency.** 1 per project and 2 overall. Idempotency key: the run ID. Steps upsert rows on
  natural keys, and step results carry counts only (never tokens).
- **Date ranges.** The first run fetches 90 days. Later runs start the day after the last fetched final day. History
  is capped at 486 days.
- **Final data only.** Days come from Google's `first_incomplete_date` or the latest day with data; otherwise today
  (Pacific) minus 3.
- **Request limits.** 25,000 rows per request, at most 4 pages per dimension set. A day that reaches the limit is
  recorded as truncated, and the UI says so.
- **Failure handling.**
  - Revoked access leads to `reauth_required`.
  - Quota or unavailable errors end the run with a code shown in the header.
  - Insight refresh runs after a successful synchronization; its failure does not undo the synchronization.
- **Reconciler.** The step `fail-stale-gsc-syncs` ends stalled runs (`SYNC_STALLED`).

## 5. Insight engine (`_shared/seo/insights`, engine `seo-v1`, deterministic)

**Inputs**
- 28 days of web data ending at the last final day, compared with the 28 days before;
- the latest succeeded audit run (titles, descriptions, headings, findings, indexability);
- the business context.

**Intent (`intent-v1`).**
- Rules: wording modifiers, a leading question word, brand terms, "near me" or a location next to an offering, and,
  only as a weak hint, the landing-page path.
- One intent signalled gives that intent; several give `mixed`; none gives `unknown`.
- The signals are stored and shown. There are no confidence percentages.

**Content candidates (`content-v1`).**
- Phrases (≤ 200 characters, at most 300) from titles, meta descriptions and H1/H2s, labelled with relevance:
  business match, repeated theme or single page.
- They are never presented as demand.

**Recommendation rules.** At most 50 per type and 500 in total. Each recommendation records:
- evidence and sources;
- the period;
- the priority and its basis;
- the next action and limitations;
- a fingerprint: sha256 of `type|subject`.

Recommendations that are no longer produced become `no_longer_detected`; they are never deleted. The nine rules:

| Type | Fires when |
|---|---|
| `low_ctr` | ≥ 100 impressions, position ≤ 10, CTR < 0.5 × the median of its position bucket (bucket n ≥ 5); priority by click gap |
| `near_first_page` | position 10–20, ≥ 50 impressions, not a brand query |
| `metadata_alignment` | ≥ 100 impressions, matched audit page whose title and H1 contain no query term (suppressed where an intent mismatch fires) |
| `intent_mismatch` | informational wording landing on a transactional path, or the reverse |
| `declining_performance` | full page coverage in both periods, previous clicks ≥ 20 and current ≤ 0.6 × previous |
| `possible_overlap` | query ≥ 50 impressions shown for ≥ 2 pages, each ≥ 10 impressions and ≥ 10 % share |
| `weak_metadata` | audit metadata findings on a page (with its Search Console demand when available) |
| `technical_issue_with_demand` | high/critical availability, indexability or canonical findings, or non-indexable, on a page with impressions; at least medium priority |
| `topic_coverage` | a business-context offering absent from all titles, descriptions and H1s |

**Page matching.** Search Console page URLs and audit pages are matched only on the crawler-normalized URL key
(`page_key_hash` = `url_key_hash`). There is no fuzzy matching.

## 6. Metric and display rules

- **Definitions.** CTR = clicks ÷ impressions. Average position is impression-weighted; lower is better.
- **Wording.** Position is never called a live rank, and impressions are never called search volume.
- **Unavailable data.** It is `null` in every RPC and `—` in the UI, never 0. Days that were not collected are gaps in
  charts.
- **Comparisons.** A delta is shown only against a previous period that was actually collected.
- **Labels.**
  - Measured data carries "Measured · Google Search Console".
  - Intent and candidates are labelled as inferred.
  - Recommendations state that nothing is applied automatically.
- **Charts.**
  - one metric per chart, with the previous period dashed;
  - legend, tooltip and table view;
  - reversed axis for position;
  - palette validated for light and dark mode.

## 7. UI

- **Route.** `/app/p/:projectId/seo[/:tab]`. Range, comparison, search type, filters, sort and the open detail
  (`query`, `page`, `rec`) are kept in the URL.
- **Header.** Property, last final day, last synchronization and status. Editors also get Connect / Reconnect,
  Sync now and Manage (property picker, disconnect).
- **States.** Every tab has loading, error, not configured, not connected, reconnect required, no property, collecting,
  empty and populated states.
- **Search types.** Search Performance uses the selected search type; the other tabs use web search and say so.
- **Keyword sources.** Keywords keeps Search Console queries, content candidates and saved keywords as separate
  views. Editors save keywords and edit tags; RLS enforces the same rule.
- **Elsewhere in the app.**
  - Project Overview has an SEO card.
  - Settings → Integrations shows the real connection state.
  - Page and recommendation details link to the Website Audit page.

## 8. Google Cloud setup (manual, free; not done for this project)

1. In Google Cloud Console, create or choose a project and enable the **Google Search Console API**.
2. Configure the OAuth consent screen:
   - user type External (Testing is enough for development);
   - app name, support email, developer contact;
   - add the scope `https://www.googleapis.com/auth/webmasters.readonly`;
   - add test users while in Testing.
3. Create an OAuth client: **Web application**. Authorized redirect URI:
   `http://localhost:3000/app/integrations/google/callback` (development). In production, use the https app URL with
   the same path.
4. Put the values in the Edge Functions environment. Locally that is `supabase/functions/.env`, which is git-ignored
   and read by `npm run dev:backend`. Never commit the values.
   - `GOOGLE_OAUTH_CLIENT_ID`
   - `GOOGLE_OAUTH_CLIENT_SECRET`
   - `GOOGLE_OAUTH_REDIRECT_URI=http://localhost:3000/app/integrations/google/callback`
   - `INTEGRATION_ENCRYPTION_KEY`: 32 random bytes, base64 (for example `openssl rand -base64 32`). Keep it outside
     the database. Rotating it requires reconnecting.
5. Restart `npm run dev:backend`. Then connect from SEO Intelligence as an owner, admin or editor of a verified
   project.

Without these values `config` answers `configured: false`, and the UI shows "not configured" with no network call.
`GOOGLE_OAUTH_BASE_URL` and `GOOGLE_API_BASE_URL` point at a local fake Google. They are honoured only when the
function runs on a local stack.

**Publishing beyond Testing.** Leaving the Testing status for external users requires Google's OAuth app
verification. The scope is "sensitive", not "restricted", and the verification has no cost.

## 9. Validation (2026-12-06)

| Check | Result | Kind |
|---|---|---|
| Unit (`npm test`) | 628/628 | fixtures: OAuth URL/PKCE/state, token crypto, property matching, sync planning, worker idempotency, engine rules, handler contract and authorization, frontend URL state, ranges, formatting, trend gaps, evidence, tags, RPC client |
| pgTAP (`supabase db reset --local`, then `npm run test:db`) | 966/966 (22 files) | local database: RLS, grants, cross-tenant, property switch, writers |
| HTTP probes (`npm run test:security`) | 17/17 (7 SEO) | local PostgREST: token, state and raw-URL columns refused; masked RPC output; tenant isolation; service-only functions; saved-keyword write rules |
| E2E (`npm run test:e2e`) | 182/182 (32 SEO on desktop, tablet and mobile) | real signed-in app, SEO reads answered by synthetic fixtures; includes dark mode, overflow checks, screenshots, and the Website Audit regression |
| Deno check (6 functions), typecheck, build, secret scan | pass | |

**Live status (updated 2026-12-10).** A Google Cloud OAuth client was configured locally (git-ignored
`supabase/functions/.env`) after this table was written. Live on the local stack (2026-12-07, and again on 2026-12-09 after the data loss): authorization,
token exchange, property listing, selection of the URL-prefix property and the Search Analytics API. On 2026-12-10
also URL Inspection, its cache, refresh after access-token expiry, revocation, reconnect and both disconnect paths
(§13).

## 10. Limitations

- **Coverage.** Only web search has dimension rows; image, video and news have totals only.
- **Google's data.** Search Console rows are sampled and rounded by Google. Anonymized queries are absent, so query
  rows do not sum to totals. Days that hit the 25,000-row limit can miss low-volume rows; they are marked truncated.
- **Intent and candidates.** Intent is a rule-based inference from wording. Candidates come from titles and headings
  only, because page bodies are not stored.
- **Recommendations.** They are heuristics for review and predict no outcome. Since `seo-v2` a project can override
  the evidence thresholds within fixed bounds (§12.3); changing a default still means a new engine version.
- **Matching.** Page matching is exact on normalized URLs. Redirected or parameterized variants are not merged.
- **Timing.** Data is final only after Google's 2–3 day delay. Synchronization is manual (button), with an initial
  run after property selection. There is no schedule.

## 11. Release gates (in addition to the M4 gates in `DEVELOPMENT_STATUS.md`)

1. ~~A live validation with a real Google OAuth client and property~~: done on the local stack on 2026-12-10 (§13).
   Repeat it once on hosted infrastructure with the production OAuth client.
2. A Google OAuth consent screen verification for external users.
3. Hosted migrations (seven M5 migrations, after the 24 M4 ones) and the `search-console` and `inngest` deploys,
   with secrets in the hosting secret store.
4. Encryption key management: a production key, a rotation procedure (`key_version`) and a backup policy.
5. A scheduled synchronization (for example daily) with quota monitoring, if wanted.
6. Monitoring with scrubbing of codes and tokens (Sentry), as for M4.

## 12. seo-v2: advanced SEO intelligence (2026-12-07)

Migrations `20261218090000` (schema and writers), `20261218090100` (engine inputs and storage) and
`20261218090200` (reads). Engine `seo-v2`; `intent-v1` and `content-v1` are unchanged. No paid API, no Firecrawl
request, no new Google scope.

### 12.1 Rules

All rules read stored data only. Thresholds are the defaults below unless the project overrides them (§12.3).

| Type | Fires when | Effort | Validation |
|---|---|---|---|
| `low_ctr` | ≥ `min_query_impressions` (100) and CTR < half the median of its position bucket | low | CTR at a similar position over the next equal period |
| `near_first_page` | ≥ `striking_min_impressions` (50), position > 10 and ≤ `striking_max_position` (20) | medium | position and clicks over the next period |
| `emerging_query` | no impressions in the previous period, ≥ `emerging_min_impressions` (50), not a brand query | low | impressions continue over the next period |
| `declining_query` | ≥ `change_min_clicks` (20) previous clicks and ≤ `change_drop_ratio` (0.6) of them now, including queries no longer shown; states the signal (not shown, position ≥ 3 places, impressions ≤ 60%, otherwise CTR) | medium | clicks, impressions, position over the next period |
| `declining_performance` | the page version of the same thresholds | medium | page clicks and impressions |
| `content_gap` | ≥ `min_query_impressions`; no audited page names every query word in title, description or H1. "Expand" when only subheadings (outside nav/footer) do; otherwise "new page". Observed demand (impressions) and the inferred gap are separate sentences; an offering match raises low to medium | medium / high | audit confirms coverage, then impressions and position |
| `possible_overlap` | two or more pages share a query; persistence (`persistent`, `new`, `not_comparable`) from the previous period's query+page rows; a new split lowers priority one step. Called "possible cannibalization", an investigation signal | medium | one page takes most impressions |
| `internal_link` | an audited, indexable page with position > 3 and ≤ striking distance; up to 3 audited, indexable pages that share at least two of its top queries' words (title, H1, H2/H3) and do not link to it yet in the latest crawl | low | a new audit shows the links |
| `indexing_conflict` | a stored URL Inspection result conflicts with the audit (Google not indexed while the audit found it indexable or it has impressions; Google indexed while the audit found it not indexable) or Google chose another canonical | medium | inspect again after a recrawl |
| `metadata_alignment`, `intent_mismatch`, `weak_metadata`, `technical_issue_with_demand`, `topic_coverage` | as in seo-v1 (§5), with the query thresholds configurable | low / high | see `action-plan.ts` |

Change rules run only when every day of both query periods was fetched and none was truncated.

### 12.2 Action plan and deduplication

Every recommendation has `effort` (size of the change, not a time) and `validation` (how to confirm it with data
Asimply measures). No traffic, revenue or ranking forecast is made. Overlaps are consolidated:
- metadata alignment → content gap (same query);
- topic coverage → content gap (the offering's words are in the query);
- emerging query → near first page, low CTR or content gap (same query).

The dropped item is listed in the kept item's `related` as `merged`. Items about the same page reference each other as
`same_page`. Nothing disappears silently.

### 12.3 Thresholds

`seo_settings.thresholds` holds overrides only. They are written through the `settings` action of `search-console`
(editors and up; zod) and `seo_save_settings` (service role; `seo_internal.valid_thresholds`, also a table check).
Unknown keys, non-numbers and values out of bounds are refused. Bounds: query and striking impressions 10–100,000
(whole), striking position 11–50, emerging impressions 10–100,000 (whole), previous clicks 5–100,000 (whole), drop ratio
0.1–0.9. Stored overrides that fail validation are ignored as a whole. The thresholds used are stored in
`seo_insight_state.thresholds` and in each item's evidence.

### 12.4 Change detection (`seo_changes`)

Gains, losses, new and lost rows for queries or pages between the range and a comparison range of equal length.
Final days only, because ranges end at the last final day. Clicks and impressions are summed; CTR comes from the
totals; position is impression-weighted.
- **Row filter.** A row counts when it reached the minimum impressions (default 10) in either period.
- **Ordering.** By change size; keyset cursors are bound to every argument.
- **`comparable`.** False when either period has a missing or truncated day; the UI then warns that new and lost may
  be artefacts.
- **Unattributed clicks.** The property totals are returned beside the row sums. The difference (anonymized queries
  and rows beyond Google's limits) is shown as "queries Google does not list".

### 12.5 URL Inspection

`inspect` action: editors and up. The flow, in order:
1. **Page.** The page key must belong to the project (latest audit page by `url_key_hash`, else a Search Console page
   row), and its raw URL must belong to the selected property.
2. **Scope.** The granted scope must include `webmasters.readonly` or `webmasters`.
3. **Reservation.** `seo_reserve_inspection` either serves the cache (24 h, 1 h when forced) or counts one request
   (100 per project per rolling 24 h; IQ001 → 429). The quota is well below Google's own 2,000/day and 600/minute per
   property.
4. **Request.** One request, with no retry. The response is validated with zod, and only the index status is kept.
   - **Stored.** Verdict, coverage, indexing, robots.txt and fetch states, crawled as, last crawl, both canonicals and
     whether they match.
   - **Failure.** The last result is kept and an error code is recorded.

Browsers read masked URLs only. The page drawer shows Google's report in its own section, above the audit.

### 12.6 UI

- **Overview.** A compact "What changed" panel.
- **Search Performance.** The full panel: queries or pages, four kinds with counts, pager, coverage and unattributed
  notes.
- **Keywords.** A fourth view, "Keyword opportunities": query-level types only, with a note that no volume or
  difficulty is used.
- **Opportunities.** Category shortcuts and a "Rules and evidence thresholds" panel (read-only for viewers); effort is
  shown in the list.
- **Recommendation drawer.** Adds effort, validation and related items.
- **Page drawer.** Adds the Google indexing section with Inspect (editors).

All new state is in the URL (`change`, `cdim`, `view=opportunities`, `rtype`).

### 12.7 Validation (2026-12-07)

| Check | Result |
|---|---|
| Unit | 644/644 (10 new rule tests, 4 new handler tests, 2 new frontend tests) |
| pgTAP | 1037/1037, 23 files (new `seo_intelligence_v2_test.sql`: 71) |
| HTTP probes | 17/17 (SEO probes extended to inspections, settings, quota table, `seo_changes`, new writers) |
| E2E | 194/194 (4 new SEO tests on desktop, tablet and mobile: what changed, keyword opportunities, opportunities v2, Google indexing drawer) |

All of it runs on fixtures and the local stack. URL Inspection has **not** been called against Google.

### 12.8 Limitations

- **Content gaps.** Content gaps compare titles, descriptions and headings only, because page bodies are not stored.
- **Internal-link relevance.** Relevance is shared wording, and navigation links count as links.
- **Change detection.** Change detection compares adjacent periods and models no seasonality.
- **Engine inputs.** Engine inputs are bounded: 500 lost queries, 5,000 previous query+page rows and 20,000 links. Beyond
  that, rules see a subset.
- **URL Inspection.** URL Inspection is manual per page, with no bulk inspection.

## 13. Acceptance status (2026-12-10)

Kinds: **implemented** (code in `main`), **fixture validated** (unit, pgTAP, HTTP probes, E2E with synthetic Google
answers), **live validated** (real Google, local stack), **blocked** (needs a person or an approval),
**production-ready** (nothing in M5 is).

| Capability | Implemented | Fixture validated | Live validated | Open |
|---|---|---|---|---|
| OAuth connect (PKCE, hashed single-use state, read-only scope, encrypted refresh token) | yes | yes | yes (2026-12-07, 2026-12-09) | |
| Property listing and selection (exact match only) | yes | yes | yes: `https://mafazstudios.netlify.app/`, URL prefix, `siteOwner` | |
| Synchronization (initial 90 days, incremental, final days only, idempotent) | yes | yes | yes: initial 18 requests / 16 rows, incremental 0 / 0 (2026-12-09) | |
| Dashboards on real data (Overview, Performance, Keywords, Pages, Opportunities) | yes | yes (E2E 3 viewports) | real data is all zero for this new property, so only the empty and zero paths are live | populated live charts need a property with impressions |
| Recommendation engine `seo-v2` | yes | yes | 3 `topic_coverage` items from the real audit and business context; the Search Console rules had no demand to fire on | |
| URL Inspection | yes | yes | yes: homepage, verdict `NEUTRAL`, "URL is unknown to Google", one quota count (16:09 UTC); restored after the deletion test (17:35 UTC) | |
| Inspection cache | yes | yes | yes: second Inspect answered "A recent result was reused"; `inspected_at` and quota count unchanged; the cache branch returns before any token or Google call (`actions-intel.ts:43`) | |
| Access-token refresh after expiry | yes | yes | yes: no access token is ever stored; a sync (18 requests) and the inspection succeeded about 26 h after the 2026-12-09 authorization, so through `grant_type=refresh_token` | |
| Reconnect | yes | yes | yes: `gsc.oauth.connected` `reconnect: true`, property kept, sync started; after revocation (17:14 UTC) a new encrypted token, error cleared, and the callback's live property listing selected the previous property (`actions-connect.ts:51`) | |
| Revoked access → `reauth_required` | yes | yes | yes: access removed at Google; the next Google call (property listing from the connection drawer) got `invalid_grant`; status `reauth_required`, `GOOGLE_AUTH_REVOKED`, token and nonce cleared, all data kept (17:10:59 UTC) | see note A |
| Disconnect keeping data | yes | yes | yes: `data_deleted: false`, `revoked: true`; inspection and daily totals kept | |
| Disconnect deleting data | yes | yes | yes, on the demonstration project after verified backup `20261210T171556Z-before-delete-test`: daily totals 20 → 0, fetched days 819 → 0, inspection 1 → 0, the `url_inspection` recommendation 1 → 0; organization, project, 2 verifications, business context, 2 audit runs, 7 findings, 3 business-context recommendations, 27 candidates, sync history and quota row unchanged; Google revocation confirmed | see note B |
| Restoration | yes | yes | yes: connect, property re-selected, sync 18 requests / 20 rows (2026-12-05 to 2026-12-09, zero impressions), homepage inspected again (17:35 UTC) | |
| RLS, column grants, service-only writers | yes | yes (pgTAP 1037, probes 17) | live database inspected 2026-12-10: no browser grant on a secret column, RLS on every `gsc_*`/`seo_*` table, no `security definer` SEO function callable by `anon`/`authenticated` | |
| Local database safety (backup, guarded reset, hook) | yes | yes (`tests/db-safety.test.ts`) | final backup `20261210T173608Z-m5-final` verified (42 tables, 1066 rows) | |

**Note A, where revocation is detected.** Revocation is detected by the first Google call that needs a fresh access
token. A synchronization whose window is already up to date makes zero Google requests (`worker.ts` 146–162) and
finishes `succeeded` without contacting Google, so it cannot notice a revocation; the live run showed exactly that (sync
at 17:10:50, 0 requests, `succeeded`; detection at 17:10:59 by the drawer's property listing through
`withAccessToken`). The worker's own `invalid_grant` path (`recordFailure` → `requireReauthorization`) is covered by
unit tests and was not triggered live.

**Note B, deletion details.** `seo_disconnect(..., true)` deletes per project only (§2). The insight state is deleted
and immediately rebuilt by the post-disconnect refresh from audit data alone (`search_console_included: false`); that
is intended. `seo_disconnect` returns `rows_deleted`, which counts only `gsc_dimension_daily`; the value is internal
(read in `index.ts`, never returned to the browser or logged), so it is documented, not changed.

M5 is complete for local development. Production readiness needs §11 items 1 (on hosted) to 6.

## 14. seo-v3: websites without search traffic (2026-12-11)

A new website has no impressions, so the Search Console rules have nothing to fire on. Migration
`20261220090000_seo_keyword_ideas.sql`; engine `seo-v3`, extractor `content-v2`, ideas `ideas-v1`. No external request.

**Rules**
- `indexing_conflict`: when Google has not indexed a page that the audit found indexable and that has no impressions, the
  item says so in plain words. It is high priority for the homepage and medium for other pages (it was low). The advice
  depends on the cause: "unknown to Google" leads to requesting indexing, a sitemap and links; "crawled, not indexed"
  leads to the page itself. Real conflicts keep the earlier wording.
- `topic_coverage`: names the closest page and the words it lacks. Medium priority while the site has no impressions in
  the period, otherwise as before.
- Content candidates leave out slogans, phrases joined by "and" or "&", and single words.

**Keyword ideas** (`keyword-ideas.ts`, `coverage.ts`, table `seo_keyword_ideas`, read `seo_keyword_ideas(uuid)`)
- Each offering alone, with up to three target locations and up to two target customers; at most 100 per project.
- Stored: phrase, offering (topic cluster), kind, coverage (`covered`, `partial`, `none`), closest page, missing words.
  Intent comes from `intent-v1`. The action text is derived in the browser (`keywordIdeas.ts`).
- Coverage compares titles, descriptions and main headings only. "Named on a page" does not mean the page answers it.
- They are suggestions. They are never merged with measured queries, and no volume, difficulty, cost or position is stored.

**Screens**
- Overview, when the collected days have zero impressions: what Google reported, the next steps, the offerings as
  keywords, audit issues, the AI summary and links to the AI tools. The numbers and the chart are behind a disclosure.
- Keywords › Keyword ideas. Search Performance and the project Overview say that the zeros are real.

### Free data sources (official pages read on 2026-12-11; none is integrated)

| Source | Access and cost | Useful now |
|---|---|---|
| [PageSpeed Insights API](https://developers.google.com/speed/docs/insights/v5/get-started) | Google Cloud API key. The pages read state no quota and no price. Lab data from Lighthouse works for any public page. Google plans to remove real-user data from this API and names the CrUX API instead | Yes: speed and mobile findings need no traffic |
| [CrUX API](https://developer.chrome.com/docs/crux/api) | API key; 150 queries a minute per project, "offered without charge", and more cannot be bought. Data is CC BY 4.0 | Not for a new site: pages below a popularity threshold are not included |
| [Google Trends API](https://developers.google.com/search/apis/trends) | Alpha, by application, limited testers. No price or quota stated. Scaled interest, not volume | Not plannable; applying costs nothing |
| [Google Ads API keyword planning](https://developers.google.com/google-ads/api/docs/api-policy/access-levels) | Needs Basic or Standard access and brand verification. The permitted use is tools that help create and manage Google Ads campaigns | No: an SEO-only tool does not fit the stated use |
