# M5: SEO Intelligence (Google Search Console, keywords, opportunities)

Status: **built for local development (2026-12-06), validated with fixtures only.** No Google credentials were
configured, so the live Google integration has not been exercised end to end. Not production-ready (see §11).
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

**Not validated live.** None of the following has run against real Google:
- the authorization, the token exchange and its refresh;
- property listing;
- the Search Analytics API;
- revocation.

The contract tests use responses shaped after Google's documented formats. They do not prove that the live
integration works. The first live check needs a Google Cloud OAuth client (§8) and a property the test account owns.

## 10. Limitations

- **Coverage.** Only web search has dimension rows; image, video and news have totals only.
- **Google's data.** Search Console rows are sampled and rounded by Google. Anonymized queries are absent, so query
  rows do not sum to totals. Days that hit the 25,000-row limit can miss low-volume rows; they are marked truncated.
- **Intent and candidates.** Intent is a rule-based inference from wording. Candidates come from titles and headings
  only, because page bodies are not stored.
- **Recommendations.** They are heuristics for review and predict no outcome. Thresholds are fixed in `seo-v1`;
  changing them means a new engine version.
- **Matching.** Page matching is exact on normalized URLs. Redirected or parameterized variants are not merged.
- **Timing.** Data is final only after Google's 2–3 day delay. Synchronization is manual (button), with an initial
  run after property selection. There is no schedule.

## 11. Release gates (in addition to the M4 gates in `DEVELOPMENT_STATUS.md`)

1. A live validation with a real Google OAuth client and property (connect, select, sync, refresh after token
   expiry, revoke at Google, reconnect, disconnect with and without deletion).
2. A Google OAuth consent screen verification for external users.
3. Hosted migrations (four M5 migrations, after the 24 M4 ones) and the `search-console` and `inngest` deploys,
   with secrets in the hosting secret store.
4. Encryption key management: a production key, a rotation procedure (`key_version`) and a backup policy.
5. A scheduled synchronization (for example daily) with quota monitoring, if wanted.
6. Monitoring with scrubbing of codes and tokens (Sentry), as for M4.
