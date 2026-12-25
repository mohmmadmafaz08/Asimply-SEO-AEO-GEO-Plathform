# Development status

Last updated: 2026-12-25 (documentation only; the last code change is 2026-12-15). Update after every milestone and
before ending a major session. Never put credentials, keys, tokens or personal data here. Verify everything
below against `git log` and the working tree.

## Where things stand (checked 2026-12-25)

- **Built for local development:** M1 to M9. No later milestone is started. Nothing is production-ready.
- **On GitHub:** `main` is at `91719fb`, so M1 to M9 are pushed. Older notes below that say "not pushed" or "committed
  locally" describe the day they were written. This file records no deployment or hosted migration for M4 to M9.
- **GitHub protection:** the repository is public. Secret scanning and push protection are both **on** (repository
  settings read through the GitHub API on 2026-12-25). Earlier notes said push protection was off.
- **Checked again on `91719fb`:** typecheck and build clean, unit tests 858/858, secret scan of tracked files clean.
  The database, HTTP, Deno and browser checks were not run again; their latest results are in the M9 section.
- **Next step:** see "Exact next actionable step" at the end.

## M9 Competitor Intelligence (2026-12-15): COMPLETE FOR LOCAL DEVELOPMENT

As-built record `docs/architecture/m9-competitor-intelligence.md`, ADR 0012, local validation
`docs/testing/competitors-local.md`. Not production-ready: nothing is deployed. Migrations
`20261226090000_competitor_intelligence.sql` and `20261226090100_competitor_functions.sql` are applied locally only,
after verified backup `20261215T150250Z`. **M9 commits: `6d18121` (first part), `9db7e73`,
`91719fb`** (on `origin/main`).

**Built:** competitor management (at most five, entered by a person), a bounded reader of public pages, comparison of
positioning, topics, questions and technical checks (`compete-v2`), opportunities with evidence that become Action Plan
tasks, change history with an optional weekly or monthly refresh, competitor context in alerts and update
investigations, an optional AI strategist (`ai-v5`), and the five-area Competitors screen. No traffic, ranking, volume or
authority figure is shown for a competitor.

**Validation:**
- *Synthetic* (`.example` websites, own organization): two readings, 5 changes, 16 opportunities.
- *Real public websites*, through the app, into a separate local organization: three competitors with 9, 11 and 11 pages read (the first reached the 90 s limit) and
  the demonstration website with 1 page (it has no sitemap). The first run failed because one website needed more CPU than an
  Edge Function may use; the crawl now runs in one-page steps (`competitor-v3`) and later runs completed.
- No live AI call was made. No change on a real competitor has been observed yet (needs a later second reading).

| Check | Result |
|---|---|
| Typecheck, build, Deno check of all nine Edge Functions, secret scan | clean |
| Unit | 858/858 |
| pgTAP | 1514/1514, 30 files |
| HTTP probes (with `npm run dev:backend`) | 41/41 |
| M9 browser workflow (opt-in: `COMPETITORS_WORKFLOW=1`, real websites `COMPETITORS_LIVE=1`) | 8/8 |
| E2E default suite (backend stopped) | 294 passed, 7 failed, 92 skipped |
| The 7, after the corrections below | all pass (`settings-integrations` needs the backend) |

The full suite was not run again after the corrections; the affected specs were. Five of the 7 came from the read-only
test guard, which did not know the five new competitor read functions (all `stable`, security invoker): they are now listed by name, and
any competitor write or analysis request fails a test. The design review also looked for the page behind an open detail
panel in a way that depended on timing. The seventh (`ai.spec.ts`, stored summary) passed on rerun; its one failure was not explained. In one rerun with several workers, six mobile tests timed out; alone, all 32 mobile tests of
those specs passed. This machine has about 1 GB of free memory beside Docker.

**Open before hosted use:** publish the crawler information page that the user agent names, approve the release
(ADR 0012), and re-check the CPU limit on the hosted runtime.

**Also fixed:** `generationRow` in the `seo-ai` store did not accept the kinds `event` and `recovery`.

Next: the user's own check (`docs/testing/competitors-local.md`). No later milestone is started.

## M8 review and corrections (2026-12-15): `impact-v2`

The committed M8 was reviewed against its brief. Defects and gaps were corrected; what and why is in
`docs/architecture/m8-algorithm-updates.md` §9. Migrations `20261224090000_algorithm_update_evidence.sql` and
`20261225090000_algorithm_update_audit_fix.sql` are applied locally only, after verified backup `20261215T134613Z`.
No table, prompt, AI gate or limit changed. No AI call, website write, deployment or push was made.

- Real data: the official feed was ingested again (12 unchanged). The demonstration project was re-assessed on its own
  data: 9 insufficient data, 2 pending, 1 not applicable.
- Synthetic data: the seven `*.updates.test` projects were re-seeded, with the expected outcome for each.

| Check | Result |
|---|---|
| Typecheck, build, Deno check of all eight Edge Functions, secret scan | clean |
| Unit | 787/787 |
| pgTAP | 1439/1439, 29 files (`seo_updates_test.sql`: 89) |
| HTTP probes (with `npm run dev:backend`; 3 skip without it) | 34/34 |
| M8 browser workflow (new, opt-in: `UPDATES_WORKFLOW=1`), desktop, tablet, 390 px | 6/6 |
| E2E default suite | 274 passed, 17 failed, 72 skipped, while the machine had under 0.1 GB of free memory |
| The 17, rerun alone | 16 passed; `settings-integrations` failed |

`settings-integrations` (also recorded below) needs the real `wordpress` Edge Function: it gets HTTP 503 without
`npm run dev:backend` and passes with it. Do not run the full E2E suite beside the backend or a seed on this machine.

Commit: `e6bc129` (on `origin/main`).

Next: the user's own check (`docs/testing/algorithm-updates-local.md`). No later milestone is started.

## M8 Google algorithm updates (2026-12-14): COMPLETE FOR LOCAL DEVELOPMENT

Design and as-built record `docs/architecture/m8-algorithm-updates.md`, ADR 0011, local validation
`docs/testing/algorithm-updates-local.md`. Not production-ready: nothing is deployed. Migration
`20261223090000_algorithm_updates.sql` is applied locally only (`supabase migration up --local`); backup before it
`20261214T152537Z` (verified). **M8 commit: `7cc2caa`** (on `origin/main`).

**Built:**
- *Official update ingestion.* Google Search Status Dashboard feed (`incidents.json`) only. Records have stable IDs and
  content-hash deduplication. Revisions are append-only (`search_update_revisions`). The sync lease is
  `search_updates_sync_begin` / `_store` / `_sync_fail`, and sync state and freshness are kept in `search_update_sync`.
  Ingestion runs every three hours (Inngest `seo-search-updates-sync`, `41 */3 * * *`) and on demand (`scripts/updates-local.ts ingest`). Nothing can be added by hand.
- *Impact engine `impact-v1`.* Deterministic and never scored. It compares equal, weekday-aligned baseline, rollout and
  post windows, with a final window of 28 days and early windows of 14 or 21 days. An ongoing rollout is pending, with
  a preliminary comparison. Missing days give insufficient data, never zero. It reuses the M7 volume floors and change
  threshold.
  - Outcomes: decline, improvement, mixed, no material change, insufficient data, pending, not applicable (Discover).
  - Breakdowns: pages, queries, devices, countries and monitored keywords, each with an overlap flag.
  - Stored only through `seo_store_update_assessments`, with a generation from `seo_monitoring_begin`. The stale guard
    refuses an older generation or older data. A manual run claims `seo_impact_reserve`, an atomic 120 s reservation.
- *Investigation.* Items graded observed, supported, possible or insufficient, each with a source, relevance and
  limitations. Competitors, backlinks, penalties and ranking factors are always listed as not measured. No cause is
  ever attributed.
- *Recovery plan inside the existing Action Plan.* Items are grouped immediate, short-term and monitoring. A user can
  review, edit (note and action override), save, dismiss, or convert an item to an ordinary `seo_tasks` row (source
  `algorithm_update`, deduplicated by source_ref). Only M6 title and meta description items can be executed. Nothing
  changes a website automatically.
- *Progress timeline.* Implementation events (tasks, applied changes) are kept separate from performance windows. The
  copy never says "recovered".
- *AI Recovery Advisor* (optional). `seo-ai` kind `recovery`, prompt `ai-v4`, validated by `validate-recovery.ts`
  under the M5 gates and daily limits. The feature works fully without it.
- *Frontend.* The SEO Intelligence tab "Algorithm Updates" has:
  - a timeline with type and status filters, sync freshness and an honest insufficient-data message;
  - a detail view with the official record, plus Impact (lazy chart with phase bands and a table view),
    Investigation and Recovery areas;
  - links to the SEO, Audit and Action Plan views.

**Validation:**
- *Real (official) data.* The feed was ingested twice: 12 inserted, then 12 unchanged.
- *Real demonstration project, assessed with its real data* (12 assessed, 0 stale). Outcomes:
  - December spam update and December core update: pending (core preliminary);
  - November core update: insufficient data (low volume);
  - the other updates: insufficient data (missing days);
  - Discover: not applicable.
  - No fabricated traffic was written to it.
- *Synthetic data.* Organization "Algorithm validation (synthetic)", seven projects on `*.updates.test`, anchored on
  the May 2026 core update (2026-05-21 to 06-02):
  - decline, improvement, stable (no material change) and mixed all reached final assessments;
  - missing days, short history and no traffic gave insufficient data;
  - a second run stored 0 stale results.
- *No live AI recovery advice was generated*, because the synthetic projects have no AI authorization. The validator
  is covered by unit tests.

**Regression (2026-12-14):**

| Check | Result |
|---|---|
| Typecheck (`npm run lint`), build | clean (existing chunk-size warning only) |
| Deno check, all eight Edge Functions | clean |
| Unit | 777/777 |
| pgTAP | 1428/1428, 29 files (new `seo_updates_test.sql`, 78) |
| HTTP probes | 34/34 (new `updates-boundary`, 7; the sync row is restored afterwards) |
| Secret scan (tracked and staged files) | clean |
| E2E default suite (3 workers) | 287 passed, 4 failed, 72 skipped |
| The 4, rerun | 3 passed (seo-update-recovery, seo-keywords, audit-real-data under load); settings-integrations (desktop) still fails |
| Update design screens (`-g seo-update`, after the final copy changes) | 6 passed, 8 skipped by project rules |

The remaining failure is not caused by M8. Its skeleton never clears: "Loading the WordPress connection"
(`WordpressRow.tsx`) waits on the real `wordpress` Edge Function, which the E2E harness does not mock. This is the same
slow-Edge-runtime symptom recorded for M7. M8 changed no settings, WordPress or routing code.

**Limitations:**
- The real property has too little traffic for a final assessment.
- No live AI recovery call was made.
- Only Google's official feed is a source; unconfirmed updates are never listed.
- The build chunk-size warning is unchanged.

Spend this session: zero. The only external requests were to Google's public status feed; there were no Firecrawl,
Gemini or Search Console calls.

## M7 Search Console monitoring (2026-12-14): COMPLETE FOR LOCAL DEVELOPMENT

Design and as-built record `docs/architecture/m7-search-monitoring.md`, ADR 0010, local validation
`docs/testing/monitoring-local.md`. Not production-ready: nothing is deployed. The three migrations
(`20261222090000`, `20261222090100`, `20261222090200`) are applied locally only. **M7 commit: `01bd6ad`** (on
`origin/main`).

**Built:** hourly Inngest schedule (`seo-gsc-schedule`, `seo_monitoring_due`) on top of the M5 incremental sync;
deterministic rules `monitor-v1` (7 vs 7 final days on the same weekdays, 28-day persistence, volume floors, 5-of-7
consistency, no evaluation of incomplete periods); alerts with fingerprint deduplication, clear and redetect; masked
evidence (contributors, URL Inspection, audit findings, recorded M6 changes) and deterministic investigation steps that
never name a cause; optional AI explanation (`seo-ai` kind `event`, prompt `ai-v3`, `validate-event.ts`); statuses New,
Investigating, Resolved, Ignored with append-only history; manual investigation tasks (source `performance_event`);
Monitoring tab, open-alert count, monitored pages and keyword topic groups, custom range up to 365 days.

**Validation:** detection, the alert lifecycle and tasks only on the synthetic organization
(`docs/testing/monitoring-local.md`): seed results match the expected table (decline 4 alerts, improvement 6, stable,
low volume, missing days, new site and revoked as documented; the second engine run updates instead of duplicating).
The only real property has no impressions (the zero-traffic path). No live AI explanation was generated: the synthetic
projects have no AI authorization.

**Regression (2026-12-14):**

| Check | Result |
|---|---|
| Typecheck (`npm run lint`), build | clean (existing chunk-size warning only) |
| Deno check, all eight Edge Functions | clean |
| Unit | 745/745 |
| pgTAP | 1324/1324, 28 files |
| HTTP probes | 25/25 (Edge Functions served with the `dev:backend` environment, without Inngest) |
| Secret scan (tracked files) | clean |
| E2E default suite (3 workers) | 264 passed, 23 failed, 64 skipped (opt-in live specs) |
| The 23, after the fix below | 21 passed; the other 2 passed again with 1 worker |
| Monitoring workflow (`--project=monitoring`, opt-in, after a re-seed) | 6/6 |

The 23 failures came from the E2E read-only guard (`tests/e2e/authenticated/support.ts`): the new read RPCs
`seo_monitoring_status`, `seo_events`, `seo_event` and `seo_monitored` (all `stable`, security invoker) were missing from
its allowlist of POST reads, so every page that shows the open-alert count was flagged as a write. They are now listed.
The 2 that failed again (WordPress connection panel and the workspace still loading) are the known slow-Edge-runtime
symptom and passed alone.

Backup before the migrations: `20261213T095437Z` (verified). Spend this session: zero; no Firecrawl, Gemini or Google
request was made (the Inngest scheduler was not running).

**Review corrections (2026-12-14, migration `20261222090200`, backup before it `20261214T150252Z`, verified):**
1. *Stale evaluations.* Each evaluation takes a generation (`seo_monitoring_begin`) before loading its inputs.
   `seo_store_monitoring` refuses, under its project lock, an older generation or older data, and returns
   `stale: true` with no change to events, occurrences, clearing or state.
2. *Manual evaluation.* The read-then-run cooldown is replaced by an atomic reservation (`seo_monitoring_reserve`,
   one insert-or-update with a token). A failure releases the reservation by token; a crash lets it expire after the
   interval.
3. *Scheduled organization limit.* `seo_create_sync_run` did **not** enforce the 10-per-organization limit; only
   `seo_monitoring_due` filtered on it. A pgTAP test showed an 11th scheduled run being created. It is now counted at
   creation under a per-organization advisory lock (`SL002`), and the scheduler skips `SL002` like `SL001`.
4. *AI explanation.* Documented as heuristic (architecture §6, ADR 0010); the deterministic evidence stays the source
   of truth. No feature change.

Targeted tests after the corrections:

| Check | Result |
|---|---|
| Typecheck | clean |
| Unit: `seo-monitoring`, `seo-search-console-handler`, `ai-event` | 43/43 (new: out-of-order run, simultaneous requests, release on failure) |
| pgTAP, all files (the sync-run function is shared with M5) | 1350/1350, 28 files (new: generations, stale refusal, reservations, `SL002`) |
| HTTP probes, `monitoring-boundary` | 7/7 (new: 10 simultaneous reservations give exactly 1 token; 12 simultaneous scheduled runs in one organization give 10 runs and 2 `SL002`) |
| Deno check: `search-console`, `inngest`, `seo-ai` | clean |
| Synthetic re-seed through the real engine | all 7 scenarios as expected; no sequential run refused as stale |

Not re-run after the corrections: the build, the default E2E suite and the browser workflow. The corrections change no
frontend code: the client schema ignores the new `stale` field.

**Still to validate live:** detection, alerts and tasks on a real property with traffic, a live AI explanation of an
alert, and the hourly scheduler against Google on a deployed stack.

## M6 WordPress integration and action engine (2026-12-13): COMPLETE FOR LOCAL DEVELOPMENT

Design `docs/architecture/m6-wordpress-action-engine.md` (§11 approved contract, §12 as built), ADR 0009, local test
environment `docs/testing/wordpress-local.md`. Not production-ready: nothing is deployed, the two migrations are applied
locally only, and no real website has been connected or written to.

**Built:** Asimply Connector 1.0.0 (WordPress plugin, zip download), Application Password connection with eight server
checks (HTTPS, verified domain, reachable, auth, connector, version, capability, SEO plugin), Yoast and Rank Math
detection including a plugin that prints no tags, health, reconnect, disconnect with revoke instructions; executable
`seo_tasks` for SEO title and meta description from audit findings, Search Console recommendations, saved AI
suggestions or by hand; preview, propose, approve (owner/admin, digest-bound), apply (durable operation key,
compare-and-swap in WordPress, retries, uncertain reconciliation, per-site limits), verification of the public page
(schedule up to two hours), rollback (refused if a person changed the value since), append-only history.

**Live validation** (local Docker: Yoast SEO 29.0, Rank Math 1.0.284), `--project=wordpress`, 4/4 workflow tests
(plus Clerk setup), on WordPress 7.0 (4.0 min) and again on 7.2 (2.9 min; the final run, with stricter checks that each
refusal comes from the intended check). WordPress updated its own core from 7.0 to 7.2 during one run and answered `503`
(maintenance) meanwhile; Asimply refused the connection and stored nothing. Automatic updates are now off in the test
sites. For both plugins: invalid password refused, Author refused, Editor connected,
plugin detected, task from a real finding, preview of the current value, propose, approve without touching the site,
duplicate apply (one accepted, one `409`), verified against the public page and the post meta, history, rollback to
the original. Yoast: an edit in WordPress after approval → Conflict, nothing overwritten; rollback refused after a later
human edit, the edit kept. Rank Math without front-end output → tasks manual with the setup instruction. Revoked
Application Password → Reconnect. Screenshots: `tests/wordpress/.local/screenshots/` (local, git-ignored).

**Regression (2026-12-13):**

| Check | Result |
|---|---|
| Typecheck (`npm run lint`), build | clean (existing chunk-size warning only) |
| Deno check, all eight Edge Functions | clean |
| Unit | 715/715 |
| pgTAP | 1238/1238, 27 files (118 new in `wordpress_action_engine_test.sql`) |
| HTTP probes | 20/20 (3 new in `wordpress-boundary.test.ts`) |
| Secret scan (tracked files) | clean |
| E2E default suite (3 workers) | 240 passed, 40 failed, 62 skipped (opt-in live specs) |
| The 40, again with 1 worker and the WordPress containers stopped | 40/40 passed |

The 40 failures were pages stuck on "Loading your workspace…": the Docker VM (3.5 GiB) ran the Edge runtime at about
1.9 GiB and 1100 % CPU and its supervisor cancelled requests, the same infrastructure symptom as the 2026-12-11 run. All
40 passed when run alone. The Edge runtime also reloads every function when it sees file-system events under
`supabase/functions/`; a request that arrives during a reload fails once (seen as `502` or an empty status).

**Not validated live:** HTTPS WordPress sites (local sites are HTTP, allowed only with `WORDPRESS_LOCAL_TEST=local` on a
local stack); a cached page that shows the change only later; a reply lost after WordPress saved; the daily limits.
These are covered by unit tests with a scripted connector and by pgTAP. The validation projects are marked verified by
the seed script (no domain verification for `*.wp.test`), and their findings come from the product's audit rules
applied to the live local pages, not from a Firecrawl crawl.

**Known limitations:** only SEO title and meta description are automated; everything else stays a manual task.
WordPress lets an Editor edit every post: the connector narrows what Asimply does, WordPress does not. Supported
versions: Yoast 20–99, Rank Math 1.0.100–1.x. A `503` from a site in maintenance is reported as "WordPress answered
with an unexpected error (WP_HTTP)", without naming maintenance.

Backup before the migrations: `20261213T073520Z` (verified). Spend: zero; no Firecrawl, Gemini, Google or real website
request was made.

## SEO for websites without search traffic (2026-12-11): COMPLETE FOR LOCAL DEVELOPMENT

Details: `docs/architecture/m5-seo-intelligence.md` §14. Engine `seo-v3`, one new table (`seo_keyword_ideas`, migration
`20261220090000`, applied locally with `supabase migration up`; not applied to hosted).

**Real data of the demonstration project, checked read-only:**
- Search Console is connected and up to date. All 91 days from 2026-09-11 to 2026-12-10 were fetched for every dimension,
  none truncated: zero clicks and impressions, and no query or page rows. The zero is genuine.
- URL Inspection of the homepage (2026-12-11): "URL is unknown to Google". The other three pages are not inspected.
- Latest audit: 4 pages, all indexable; 4 pages without a canonical URL and 3 with little text (all low severity). The
  crawl found no sitemap URL.
- AI: summary, plan and homepage suggestions are stored (2026-12-10); strategy and Copilot have never succeeded live.

**Fixed:** the missing homepage ranked as a low-priority "conflict" with advice about robots directives; keyword
candidates were mostly slogans and never used locations or customers; the Overview led with an empty chart.

**The stored insights are still `seo-v2`** until an editor presses "Refresh insights" on the Opportunities tab. A dry run
on the real inputs gave the homepage item first, three missing offerings and 24 keyword ideas.

**Regression:**

| Check | Result |
|---|---|
| Typecheck, build, Deno check of the three changed functions | clean |
| Unit | 687/687 (5 new) |
| pgTAP | 1120/1120, 26 files (18 new) |
| E2E, SEO specs (`seo-new-site`, `seo`; desktop, tablet, mobile; 2026-12-12) | 56/56 |
| HTTP probes (553xx ports exported in the shell, so `supabase status` reports them) | 17/17 |

The first full E2E run (2026-12-11) never finished: Docker stopped during it, and about 30 tablet tests then failed
on "Loading your workspace…" with `ECONNRESET` against the local API (infrastructure, not code). After a restart, only
the specs this change touches were run again. The only shared test file change (`support.ts`) adds `seo_keyword_ideas`
to the allowed read RPCs.

Backup before the migration: `20261211T102018Z` (50 tables, 1162 rows, verified). Spend: zero; no Gemini, Firecrawl or
Google API request was made by this work.

## Design system and frontend overhaul (2026-12-11): COMPLETE FOR LOCAL DEVELOPMENT

Specification `DESIGN.md`, decision ADR 0008. Frontend only: no file under `supabase/` or `scripts/` changed, and no
API contract, rule or permission.

**Built:** theme tokens with a build script and tests, two self-hosted fonts, restyled Radix controls, shared product
patterns, the shell, and every route: sign-in, onboarding, Overview, Website Audit with comparison, SEO Intelligence,
the five AI features, Action Plan, Competitors, unavailable modules, Settings and the public site.

**Removed:** unused components; the notification bell, which did nothing; the public "by the numbers" section, whose
"6 specialist AI agents" had no basis in the product; the "Privacy policy" and "Terms of service" links, which opened
the sign-up page.

**Defects found and fixed on the way:**
- Onboarding showed the previous method's token under the new method's instructions when a token request failed.
- "Copy" on the verification step reported success when the clipboard was not available.
- The address typed on the landing page was discarded at sign-up. Onboarding now fills it in.
- White on red in dark mode had a contrast of 3.70:1.
- Information icons were named by their whole tooltip text (found by the E2E suite).
- The Links tab had an invalid description list, and the pricing page skipped a heading level (found by axe).

**Regression (final code, local stack on the 553xx ports):**

| Check | Result |
|---|---|
| Typecheck, production build | clean |
| Unit | 682/682 (671 before, 11 new). A test now fails if a unit test file is missing from the `npm test` list |
| pgTAP | 1102/1102, 25 files |
| HTTP probes | 17/17 |
| Deno check | 7/7 functions |
| Secret scan, `npm audit --omit=dev` | clean, 0 vulnerabilities |
| E2E | 330 tests: 266 passed, 62 skipped by design (design specs set their own viewports and run once), 2 failed because the external Clerk development server did not answer for 7 s. Both passed when run again |
| axe (WCAG 2.0 to 2.2 A/AA and best practice) | 53 scans: 23 routes in both themes, 5 public and onboarding pages, the Copilot drawer, the command palette. 2 rules failed, both fixed; the affected screens were scanned again with 0 |

The new `editor.spec.ts` is the first browser coverage of generating, asking, saving, editing and completing tasks. Its
role and backend are simulated in the browser; the server side is covered by `tests/ai-handler.test.ts` and pgTAP.

**Measured before (`ae59857`) and after.** Production builds, Chromium, CPU slowed 4 times, median of 5 loads, two
alternating rounds (values show both), local server without compression or network delay:

| | Before | After |
|---|---|---|
| JavaScript to open the landing page (gzip) | 298.6 KB | 264.3 KB |
| JavaScript to open sign-in (gzip) | 289.5 KB | 246.5 KB |
| JavaScript to open Overview (gzip) | 303.7 KB | 311.9 KB |
| JavaScript to open SEO Intelligence (gzip) | 446.3 KB | 337.9 KB, then 113.2 KB for the chart |
| All JavaScript (gzip) | 536.0 KB | 535.6 KB |
| First paint, Overview | 284 / 288 ms | 284 / 276 ms |
| Page title visible, Overview | 1578 / 1530 ms | 1678 / 1664 ms |
| Page title visible, Website Audit | 1687 / 1665 ms | 1608 / 1644 ms |
| Page title visible, SEO Intelligence | 1854 / 1779 ms | 1926 / 1903 ms |
| Largest paint, Overview | 1680 / 1616 ms | 1976 / 2052 ms (now the stored AI summary) |
| Layout shift (worst route, Action Plan) | 0.095 | 0.075 |
| Slowest input event | 160 / 184 ms | 184 / 168 ms |
| Duplicate API requests | 0 | 0 |
| API requests on Overview | 10 | 12 (it now also shows the top issues and the AI summary) |
| Font requests | 3, one host outside the app | 2, self-hosted |
| Copilot drawer | no animation (53 to 55 fps) | 240 ms slide at 49 to 50 fps |

Public pages are lighter. Loading the workspace is not faster, and on most routes it is slightly slower.

**Open points:**
- The public copy describes features that are not built: GA4, Bing and WordPress connections, AI visibility sampling,
  automatic changes, reports. It was kept because it is business content. Review it before launch.
- A privacy policy and terms of service do not exist.
- The shared entry file is 819 KB (241.5 KB gzip: React, Clerk, Supabase, validation), so the build prints a size
  warning. The chart library is a separate 413 KB file.
- No screen-reader session and no Safari, Firefox or physical phone were tested.

Spend: zero. No Gemini, Firecrawl, DataForSEO or Google API request. No database reset, hosted change, push or deploy.

## M5 AI Intelligence (2026-12-10/11): BUILT FOR LOCAL DEVELOPMENT, PARTLY LIVE VALIDATED

Architecture `docs/architecture/m5-ai-intelligence.md`, ADR 0007.
- **Restrictions:** Gemini free tier, local stack only, Mafaz Studios demonstration project only. ₹0 spent. Not
  production-ready (architecture §10).

**Built:**
- the AI foundation: provider adapter, evidence builder, server-side validation, limits, cache;
- the AI Business SEO Summary (Overview);
- the SEO Copilot (top bar, and "Explain these changes");
- the On-Page Optimizer (page drawer);
- the Keyword and Content Strategy with briefs (Keywords › AI strategy);
- the AI SEO Action Plan (Action Plan section), with tasks, history and an honest completion provenance;
- migrations `20261219090000/0100/0200`, applied locally with `supabase migration up --local` (no reset).

**Live validation (local stack, real Gemini free tier, `gemini-3.5-flash`; ledger in `ai_generations`):**

| Capability | Result |
|---|---|
| Summary | succeeded (20 s, 4,404 in / 5,762 out tokens). Made with `ai-v1`; text near URLs was lost by a splitter bug fixed afterwards (below). Shown as stale; regenerate. |
| Action Plan | succeeded on the second attempt (44 s, 4,409 / 7,442). Same `ai-v1` text loss; shown as stale; regenerate. |
| On-Page Optimizer (homepage) | succeeded (41 s, 4,468 / 5,883). H1 and content suggestions are specific and cite real evidence. 3 items withheld, the title and description among them; probable cause a figure false positive fixed afterwards. Not re-run. |
| Strategy | **not validated live**: the provider returned 503, and the retry was refused by the project limit (10/10). |
| Copilot | **not validated live**: limit reached. |
| Limits | proven live: the attempt that would have been the 11th was refused (`AI001`). Retries count. |

The limit window is a rolling 24 hours: the first attempt (2026-12-10 18:02 UTC) expires on 2026-12-11 18:02 UTC.
Remaining live checks, then: strategy, copilot, and regenerating the summary and plan with `ai-v2`.

**Defects found by the live runs, fixed with failing tests first:**
- **Lost text.** The sentence scrubber dropped text that had a dot without a following space (URLs, file names,
  quotes) because `String.match` skips unmatched text. It now splits only at `. ! ?` plus whitespace.
- **Stripped snippets.** The output cleaner stripped HTML snippets from instructions (for example a canonical link
  element). Markup is now kept as literal text, always rendered escaped. Proposed website copy containing an HTML tag
  is rejected.
- **Figure false positive.** "between 150 and 160 characters" was flagged as an unsupported figure.
- **Undiagnosable rejections.** Withheld items now record their reason (`validation.withheld`).
- **Cache.** `PROMPT_VERSION` was bumped to `ai-v2`. Results from an earlier version are shown as stale.
- **Provider schema.** Gemini rejected the plan schema ("too many states"). Bounds now apply when parsing, not in
  the provider schema. A new output schema's first request took 195–235 s while the provider compiled it; later
  requests took 2–3 s. `AI_TIMEOUT_MS=90000` is set locally.

**Gemini usage (all free tier, no billing):**
- Pipeline: 10 attempts.
  - 5 failed: 503 ×3 attempts on the summary (`gemini-3.8-flash`, then `gemini-3.5-flash`), 1 rejected schema (plan,
    400), 1 more 503 (strategy).
  - 5 succeeded, of which 1 was the plan's retry.
  - 13,281 input / 19,087 output tokens.
- Direct diagnostics outside the pipeline: 13 `generateContent` calls.
  - 12 schema checks with a 13-token prompt: 3 ×503, 1 ×400, 8 ×200.
  - 1 real summary prompt (200).
- Free model-listing calls.
- Spend: ₹0. Firecrawl and DataForSEO: zero.

**Configuration change approved in the session:** the database guard hook in `.claude/settings.json` now runs
`${CLAUDE_PROJECT_DIR}/scripts/guard-db-commands.mjs`. The old relative path failed when the shell's directory changed.
The guard was verified to still deny a raw reset.

**Regression (2026-12-11, 553xx port remap, no external request).** It ran once in full. The suites affected by the
fixes below were then run again; the results shown are the final ones.

| Check | Result |
|---|---|
| Typecheck | clean |
| Unit | 671/671 (after fix 1) |
| Build | OK |
| Deno check | 7/7 functions |
| pgTAP | 1102/1102, 25 files (new: `ai_intelligence_test.sql`, `ai_usage_concurrency_test.sql`) |
| HTTP probes | 17/17 |
| E2E | 212/212 (desktop, tablet, mobile) |
| Secret scan (tracked) | clean |

**The first regression run found three defects, all fixed:**
1. **AI tests not running.** The `npm test` file list had lost a space (`ai-handler.test.tstests/seo-frontend.test.ts`),
   so the AI handler tests and the existing SEO frontend tests did not run: 649 tests instead of 671. Fixed; 671/671.
   - In the first corrected run, two timing-bound tests (a 300-page crawl bound and a gzip bomb, about 6.5 s each)
     failed while the full E2E suite was using the CPU. They passed alone.
2. **Mobile top bar overlap.** On a phone (Pixel 7), the new Copilot button widened the right-hand toolbar until it
   covered the project switcher, so `workspace.spec` could not click it. The switcher now shrinks and truncates the
   domain.
3. **AI requests in unrelated specs.** Specs not about AI let `seo-ai` reads reach the local functions runtime. The
   requests hung, so "Loading AI summary" never cleared (`seo.spec` screenshots) and the audit `networkidle` read
   test timed out. `support.ts` now answers every `seo-ai` read as an "AI not configured" server would, with no
   backend. Every non-read action remains a violation. AI specs use their own fixtures.

Also after the regression, `withStaleness` was changed to mark results from older prompt versions as stale (one
server function, one UI sentence, one unit assertion).

Backup before the regression: `20261210T184112Z-m5-ai-before-regression` (50 tables, 1074 rows, verified).

## M5 acceptance (2026-12-10): COMPLETE FOR LOCAL DEVELOPMENT, LIVE VALIDATED

**Not production-ready**: the release gates (architecture §11 and "Production release gates" below) stay open.
Live acceptance matrix with timestamps and evidence: `docs/architecture/m5-seo-intelligence.md` §13.

**Acceptance criteria:**

| Criterion | Result |
|---|---|
| Approved SEO Intelligence functionality implemented | met (seo-v1 + seo-v2, architecture §1–§12) |
| No known critical security or data-integrity defect | met: none found (review below) |
| Live Search Console synchronization | met (2026-12-09 and 2026-12-10; final restore sync 18 requests / 20 rows) |
| Live URL Inspection and its cache | met (verdict `NEUTRAL`, cache reuse made no request) |
| Access-token refresh after expiry | met (calls about 26 h after authorization) |
| Reconnect and revoked-access handling | met (`reauth_required`, token cleared, data kept; reconnect with property kept) |
| Both disconnect behaviours | met (keep: data kept; delete: exactly the documented rows, after a verified backup) |
| Regression tests pass | met (table below; no product code changed afterwards) |
| Demonstration workspace usable | met: connection active, data synced, homepage inspected again, audit intact |
| Verified database backup | met: `20261210T173608Z-m5-final` (42 tables, 1066 rows) |
| Documentation accurate | met by this update |

**Live session facts (2026-12-10, user-driven in the browser, verified in the database after each step):**
revocation is detected by the first Google call that needs a token; an up-to-date sync makes no Google request and
therefore cannot detect it (architecture §13, note A). `seo_disconnect` reports `rows_deleted` for dimension rows only;
internal value, never shown (note B). Google API requests in this session: syncs 18 + 18 requests, 2 URL
inspections, property listings on each reconnect; all free. Firecrawl, DataForSEO: zero.

**Defect fixed (test isolation, not product code).** `supabase/tests/seo_intelligence_test.sql` read
`seo_recommendations` as `service_role` filtered by `type` only (lines 139, 276, 278). With the real development
workspace's 3 `topic_coverage` recommendations in the database, line 278's subquery returned more than one row and
the file aborted after 56 of its tests. The three reads now also filter by the test project; no assertion changed.
Rule added to CLAUDE.md.

**Regression (2026-12-10, once, sequentially, local stack on the 553xx port remap; no Google, Firecrawl or
DataForSEO request):**

| Check | Result |
|---|---|
| Typecheck (`npm run lint`) | clean |
| Unit (`npm test`) | 650/650 |
| Build | OK |
| pgTAP (`npm run test:db`, rolled-back transactions beside the development data) | first run FAIL (defect above); after the fix 1037/1037, 23 files |
| HTTP probes (`npm run test:security`) | 17/17 |
| Deno check | 6/6 functions |
| E2E (`npm run test:e2e`, snapshot organization only, 3 workers) | 194/194 (6.9 min) |
| Secret scan (tracked) | clean |

No migration was applied or reset; the development organization's rows were compared before and after the run and
are unchanged.

**Security review (live database and code, 2026-12-10).**
- No browser grant on a token, nonce, verifier, state hash or granted-scope column.
- `gsc_oauth_states` is unreadable to browsers.
- RLS is enabled on every `gsc_*` and `seo_*` table.
- No `security definer` SEO function is executable by `anon` or `authenticated`, and `anon` can execute no SEO
  function.
- The only table-level browser grant is `DELETE` on `seo_saved_keywords`. Its RLS policy limits it to editors of
  the row's organization, as documented (architecture §2).
- Every log call in `search-console` writes IDs, counts and codes only. There is no `console.log` debug output, no
  `any`, and no TODO in the M5 server or frontend code.
- This was a targeted review of the security-relevant paths, not a line-by-line re-read of every M5 commit.

**Demonstration workspace (development organization, read-only check 2026-12-10):**
- One organization with one member, and the verified project `mafazstudios.netlify.app`.
- Search Console connection `active`: property `https://mafazstudios.netlify.app/` (URL prefix, `siteOwner`), scope
  `webmasters.readonly`, connected 2026-12-09 14:23 UTC.
- Real data: daily totals 2026-12-05 to 2026-12-08 for web, image, video and news, all 0 clicks and 0 impressions
  (new property); no dimension rows. The UI shows the honest empty and zero states.
- A real Website Audit rebuilt on 2026-12-09: one homepage run and one 4-page site run (Firecrawl, 5 requests,
  5 credits reported), 7 findings. Those credits were spent on 2026-12-09; this session spent none.
- 3 open `topic_coverage` recommendations, 0 URL inspections.

**Backups:** `20261210T153621Z` (before the regression), `20261210T154950Z` (after it),
`20261210T171556Z-before-delete-test` and `20261210T173608Z-m5-final` (final, 1066 rows), each verified by an
isolated restore. Restore: `npm run db:local -- restore <id> --confirm-replace-local-data`
(runbook `docs/runbook/local-database-safety.md`).

**M6.** (As of 2026-12-10: proposal only. Approved 2026-12-12 and built 2026-12-13: see the top of this document.)

## Local database safety (`9884980`, 2026-12-07; checked again 2026-12-09)

**What was built after the reset of 2026-12-07** (runbook `docs/runbook/local-database-safety.md`):
- **`npm run db:local`**: `backup` (pg_dump with per-table hashes, verified by restoring into the throwaway database
  `asimply_restore_check`), `verify`, `rehearse`, `list`, `restore` (takes a pre-restore backup first), and a guarded
  `reset`. The reset needs a verified backup under 30 minutes old, unchanged data and `--user-approved`.
- **A Claude Code PreToolUse hook** (`scripts/guard-db-commands.mjs`) denies:
  - a raw `supabase db reset`;
  - `supabase stop --no-backup`;
  - `supabase db push`;
  - removing Docker volumes or the database container;
  - dropping `postgres`.

  It asks before the guarded reset or restore.
- **The E2E loader** refuses to replace its snapshot organization when it holds a real member or a Search Console
  connection.

**Checked on 2026-12-09:**
- The hook classifier gave the expected verdict for 13 commands: 8 denied, 2 asked, 3 allowed.
- The live hook blocked a harmless command whose text matched the reset pattern.
- `tests/db-safety.test.ts` passes 6/6.
- Backup `20261209T092435Z-session-start` is verified (42 tables, 108 rows identical).
- `rehearse` succeeded: the stray row was removed and every table was identical.

**Recovery of the data lost on 2026-12-07 is not possible:**
- The database volume was recreated by the reset at 15:30 UTC.
- `archive_mode` was off (no WAL archive).
- No other database volume exists.
- The only older backup (`20261207T162543Z`) was taken after the reset and holds only the E2E snapshot.

The development workspace is being recreated through the normal onboarding (see M5 live validation below).

## Current milestone

**Latest: M9 Competitor Intelligence, complete for local development (2026-12-15), see the top of this document. No
next milestone has been started.** The history below is kept as written at the time.

**M5 seo-v2 (advanced SEO intelligence) built for local development (2026-12-07). Live validated and complete for local
development on 2026-12-10 (see "M5 acceptance" at the top).**
Details: architecture `m5-seo-intelligence.md` §12, ADR 0006 addendum.

**What it adds:**
- keyword opportunities, emerging and declining queries;
- content gaps, kept apart from observed demand;
- possible cannibalization with persistence across periods;
- change detection between equal final periods (`seo_changes`);
- internal-link suggestions from stored crawl links;
- Google URL Inspection with a cache, a quota and manual refresh, kept apart from the audit;
- effort, validation and deduplication on every recommendation;
- per-project evidence thresholds.

**Live Google validation, done on the local stack (2026-12-07, earlier in the session):**
- **Property.** The URL-prefix property `https://mafazstudios.netlify.app/` was verified in Search Console and
  selected in Asimply. The connection was `active` with `webmasters.readonly`.
- **Syncs.** Three real syncs succeeded. The last one, manual, made 18 requests and wrote 4 rows; Google reports zero
  clicks and impressions for this new property.

**Still open (needs the user's browser):**
- reconnect;
- revoking access at Google, then the `reauth_required` handling;
- disconnect, with and without deletion;
- a first live URL Inspection.

**Local data lost, then rebuilt.** `supabase db reset --local` (run to prove the migrations) also deleted the local
organization, project, connection, syncs and the 4-page audit used for that validation. On 2026-12-09 the workspace
was rebuilt through the normal UI: site re-verified, a homepage and a 4-page site audit (5 Firecrawl credits),
Search Console connected again from scratch (a first connection on the new project, not the reconnect flow) and
synced twice. See "M5 acceptance review" above.

**M5 SEO Intelligence built for local development (2026-12-06), validated with fixtures only.** Details:
`docs/architecture/m5-seo-intelligence.md`, ADR 0006.
- **What it covers:** Google Search Console OAuth, sync, keywords, pages, opportunities and five tabs.
- **No live Google validation:** no Google Cloud OAuth client is configured, so the live flow has never run. That
  run is a release gate.
- **DataForSEO:** the brief's DataForSEO part (`m5-brief.md`) still waits for an account and a spend cap. Its
  adapter exists and is unused.

**M4 complete for local development (2026-12-05)**, architecture §15.11. **Not production-ready:** see "Production
release gates" below. Full-site analysis stays disabled everywhere except a local stack with both switches set
(`docs/testing/live-site-workflow.md`).

## Test results (2026-12-07, M5 seo-v2)

All runs are local. No Google, Firecrawl or DataForSEO request was made by any test.

| Check | Result |
|---|---|
| Typecheck (`npm run lint`) | clean |
| Unit (`npm test`) | 644/644 |
| Build | OK |
| `supabase db reset --local` | all migrations applied, including the three seo-v2 ones |
| pgTAP (`npm run test:db`) | 1037/1037, 23 files |
| HTTP probes (`npm run test:security`) | 17/17 |
| E2E (`npm run test:e2e`) | 194/194 on a clean run |
| Deno check | 6 functions pass |
| Secret scan (tracked files) | clean |

**Earlier E2E run.** A first full E2E run, made while unit tests ran at the same time on this 7.4 GB machine, had 2
desktop timeouts. Both specs passed alone, and the clean full run passed.

**Unit timing test.** A crawl timing unit test also exceeded its budget under that load. It passes without the extra
load.

## M5 SEO Intelligence as built (2026-12-06)

Commits:
- `af6f36a`: DataForSEO adapter, no requests.
- `49e7912`: data layer, four migrations `20261217090000`–`090300`.
- `1efe214`: OAuth, sync worker and insight engine.
- `e0c7687`: five tabs, details and OAuth callback.
- `72fcf09`: HTTP probes, E2E and layout fixes.
- The docs commit that follows.

What was built:
- **Connection.**
  - Per-project Google OAuth with the `webmasters.readonly` scope only, PKCE, and a hashed single-use state.
  - The refresh token is stored with AES-256-GCM, and the browser cannot read it.
  - Property discovery, with only exact matches selectable.
  - Reconnect, and disconnect with optional deletion of the collected data.
- **Sync.** Manual and incremental, final days only, with idempotent upserts. At most 12 runs per project per 24 h.
- **Analysis.** Deterministic intent (`intent-v1`), content candidates (`content-v1`), and nine recommendation rules
  (`seo-v1`) with evidence, sources, period, priority basis, next action, limitations and a stable fingerprint.
- **UI.** Overview, Search Performance, Keywords (queries, candidates and saved keywords kept separate), Pages
  (Search Console and audit matched on the normalized URL), Opportunities.
- **Integration.** Filters and details are kept in the URL. There is an SEO card on Project Overview and a real
  status in Settings → Integrations.

Google Cloud setup (manual, free) is in architecture §8. Without it the screens show "not configured" and make no
network call.

## Test results (2026-12-06, M5 final)

All runs are local. No Google, Firecrawl or DataForSEO request was made.

| Check | Result |
|---|---|
| Typecheck (`npm run lint`) | clean |
| Unit (`npm test`) | 628/628 |
| Build | OK |
| `supabase db reset --local` | all migrations applied |
| pgTAP (`npm run test:db`) | 966/966, 22 files |
| HTTP probes (`npm run test:security`) | 17/17: 10 audit + 7 SEO |
| E2E (`npm run test:e2e`) | 182/182; 32 SEO tests on desktop, tablet and mobile; Website Audit regression included |
| Deno check | 6 functions pass |
| Secret scan (tracked files) | clean |

E2E answers SEO reads with synthetic fixtures. These tests do not prove that the live Google integration works.

Screenshots are git-ignored, under `test-results/m5-seo/<project>/`:
- `<state>-<tab>.png` for the states connected, disconnected, empty and loading;
- `dark-connected-<tab>.png` for dark mode.

Development scripts (`f4a1b46`): `npm run dev` / `dev:backend` read the local stack's ports from Docker and its keys
from `supabase status -o json`, and read migrations through `psql` in the database container. They work from a fresh
terminal without `SUPABASE_*_PORT` overrides, on Supabase CLI 3.2 and 3.5.

## Development backend fix (2026-12-05, after M4.9)

**Symptom.** On localhost:3000 the Website Audit failed with `404 Could not find the function
public.audit_run_overview(p_project_id, p_run_id) in the schema cache`.

**Cause.** The schema cache was not stale; two things combined:
1. **Configuration.** `npm run dev` was plain Vite, which read `VITE_SUPABASE_URL` from `.env.local`. That is the
   hosted project `obryxulullznoveuigfk`. Only the E2E build used the local stack.
2. **Missing migrations.** A read-only comparison shows the hosted project has 12 of 36 migrations applied (last
   `20261129130000`). All 24 M4 migrations are missing, so it has no `audit_*` function. Its Edge Functions are M3
   builds.

**Fix (local only, nothing hosted changed).**
- `npm run dev` now targets the local stack and runs a compatibility check first (`scripts/dev.mjs`,
  `scripts/dev-env.mjs`): migrations, the 13 audit RPCs, and the Clerk instance against `config.toml`.
- `npm run dev:backend` starts the Edge Functions and Inngest with a derived, local-only environment.
- `npm run dev:hosted` keeps the old target behind the same check.
- Runbook: `docs/runbook/local-development.md`. Tests: `tests/dev-env.test.ts`.

**Verified.**
- `npm run dev:hosted` refuses with the list of 13 missing functions.
- `npm run dev` starts with "schema compatible". The live workflow spec ran against the running :3000 app: onboarding,
  verification (real check of the live site), business context, a homepage run, two full-site runs, the six tabs and
  the comparison all passed in 1.2 min.
- Analyses used the local fake provider: 9 requests, 0 Firecrawl credits.

**Other modules against the hosted schema.** All 44 columns the app reads from `organizations`,
`organization_members`, `projects`, `business_contexts`, `analysis_runs` and `verification_audit_log` exist on
hosted. Only the Website Audit depends on M4 schema.

**Credits.** The balance went 977 → 976 because of a hosted homepage analysis at 15:20 UTC, started from the
hosted-configured dev server before this fix. Nothing in this session used real Firecrawl.

### Hosted backend is at M3: what applying M4 there would take (needs approval; not done)

This plan was written on 2026-12-05 and covers M4 only. The repository now has 57 migrations. If the hosted project is
still at `20261129130000`, 45 are missing there: the 24 below and 21 from M5 to M9. The repository also has nine Edge
Functions now, not five. Check the hosted state again (read-only) before using this plan.

- **Migrations, in order (24):**
  - `20261130120000_site_crawl_schema`
  - `20261130120100_site_crawl_functions`
  - `20261201090000_site_crawl_coordinator`
  - `20261202090000_page_signal_truncation`
  - `20261203090000_page_audit_rules`
  - `20261204090000_failure_attribution_sitemap_membership`
  - `20261205090000_internal_link_verification`
  - `20261206090000_link_verification_hardening`
  - `20261207090000_site_rules`
  - `20261208090000_site_rule_refinements`
  - `20261209090000_audit_queries`
  - `20261209090100_audit_reassessment`
  - `20261209090200_audit_read_functions`
  - `20261209090300_audit_read_functions_2`
  - `20261209090400_audit_compare`
  - `20261210090000_audit_display_columns`
  - `20261210090100_audit_comparison_evidence`
  - `20261210090200_audit_read_boundaries`
  - `20261211090000_audit_final_safeguards`
  - `20261212090000_audit_dashboard_projections`
  - `20261213090000_audit_evidence_levels`
  - `20261214090000_audit_link_target`
  - `20261215090000_audit_link_requested`
  - `20261216090000_audit_compare_v2`
- **Deploy in the same window:** all five Edge Functions (`inngest`, `start-analysis`, `verify-site`,
  `create-verification`, `firecrawl-test`). The M4 worker needs the M4 tables, and the M3 worker calls functions
  these migrations replace (`create_analysis_run` is dropped and recreated with `p_scope`; `transition_analysis_run`
  and `record_provider_usage` are replaced). Resync the Inngest Cloud app afterwards. `ANALYSIS_SITE_SCOPE` must
  stay unset on hosted.
- **Data:** 3 organizations, 3 projects, 7 runs, 40 verifications, no findings. Several migrations backfill
  existing rows (fingerprints, attribution, display columns), and none is reversible.
- **Risks:**
  - Runs in flight during the switch fail (no run was active at the read-only check).
  - The read-boundary migration revokes table-level `select` from `anon` and `authenticated`, so an older frontend
    build reading hosted breaks until it is updated.
  - A partial apply leaves functions and schema out of step.
- **Before applying:** take a backup (`pg_dump`), have no active runs, apply with `supabase db push` and deploy the
  functions with explicit consent, then run the compatibility check (`npm run dev:hosted`).

## M4.9 as built (details and measurements: architecture §15.11)

- M4.8 corrections: "Compare with previous" stays available when the previous run is on a later History page
  (`4a695f1`, test in `tests/audit-compare.test.tsx`). History secret-scan "discrepancy": an earlier report had
  printed only the last 15 lines; the full scan matches this document. Port clash (Windows reserving 543xx): solved
  with the CLI's `SUPABASE_*_PORT` environment overrides, `config.toml` unchanged (`docs/testing/live-site-workflow.md`).
- Local full-site workflow: `start-analysis` accepts `scope: 'site'` only with `ANALYSIS_SITE_SCOPE=local` on a local
  stack (else `403 SITE_ANALYSIS_DISABLED`); "Analyse full site" in the Website Audit only with
  `VITE_SITE_ANALYSIS=local`. The whole path (onboarding, verification, business context, homepage run, two site runs,
  six tabs, comparison) ran through the normal UI with no database operation, verified by the opt-in live test.
- Real Firecrawl: 3 runs, 9 pages, 10 requests, 10 credits; every stored field checked against the live HTML matched.
  Fixtures (zero credits): controlled changes, retry, cancel, 402, request budget, daily limit, page cap.
- Local Edge runtime: representative page 20–144 ms and about 2 MB heap for both parses; adversarial 1–4 MB inputs
  ≤ 1.44 s and ≤ 68 MB heap, bomb refused. Hosted limits not measured (release gate).
- Blockers fixed in M4.9: none beyond the comparison-availability defect above (P1). No P0 found.

## Test results (2026-12-05, M4.9 final regression, once, after all changes)

- Typecheck clean. Unit 558/558. Build OK.
- `supabase db reset --local` (all migrations from empty): OK. pgTAP 858/858 (21 files). HTTP probes 10/10.
- E2E (snapshot loaded, 3 workers): 151/152 passed; `audit-real-data.spec.ts:72` (bounded server queries,
  signed-in-tablet) timed out once under load and passed when rerun alone (8/8, 23.6 s for that test). Same
  intermittent load-related timeout class as noted earlier; not changed by M4.9.
- Opt-in live workflow test (`--project=live`, real Firecrawl): 1/1 passed (1.4 min), before the final changes to
  documentation only.
- Deno checks: all five functions pass. Secret scan (tracked): clean.

## Production release gates (all open; none is needed for local development)

1. Hosted Edge runtime CPU and memory for the Inngest worker with rendered and source HTML (needs a deployment).
2. Production Clerk instance and auth isolation (ADR 0004).
3. Enabling site runs for real users: a reviewed server-side switch for hosted environments, plan limits per paid
   plan, and a decision on the default page cap (today 10).
4. Hosted migrations, function deploys and secrets (Firecrawl key, encryption key) in the hosting secret store.
5. GitHub repository is public; its history contains a Clerk test key that the owner reports as revoked. Decide whether
   the repository stays public. (Secret scanning and push protection are on, checked 2026-12-25.)
6. The deliberate-defect validation site (architecture §14 items 1–3) crawled once on hosted infrastructure.
7. Monitoring and error reporting (Sentry with scrubbing) before real customers.

## Deferred backlog (P2/P3, not blockers)

- P2: credits of a failed provider request are recorded as unknown (`credits_used` null), so reported credits can
  under-count what Firecrawl bills (live: 9 reported, 10 billed). Request counts and budgets are exact.
- P2: provider retries spend the run's request reservation, so a flaky provider can leave later pages `skipped
  (budget)` in a partial run. Cost-safe by design; a separate retry allowance could be considered.
- P2: the onboarding analysis is homepage-only; a first full-site run needs a second click.
- P2: no sitemap → discovery relies on links only (correct, but worth a hint in the UI).
- P3: the intermittent E2E timeout under 3-worker load (`audit-real-data.spec.ts:72`).
- P3: Supabase CLI 3.2.0 locally (3.5.0 available).

## Test results (2026-12-05, M4.8 final validation, after M4.8d)

- Unit 552/552 (each submilestone commit also checked alone in a clean worktree: typecheck clean, unit 534 / 544 /
  547 / 552). Typecheck clean. Build OK.
- Empty rebuild (`supabase db reset --local`): pgTAP 858/858 (21 files). HTTP probes 10/10.
- Populated upgrade: reset to `20261215090000`, benchmark seed (64,860 findings), the live v1 function copied, then
  `supabase migration up` (1.7 s, one `audit_compare` left). Equivalence of the copied v1 with the migrated function:
  627 calls, 741,524 rows, 0 differences, 0 count mismatches.
- Benchmark of the migrated function (300 × 300, 18,300 rows, PostgREST + RLS, 15 iterations), p50 / p95 ms: first
  page 813 / 868, next page 817 / 880, page 5 816 / 1,059, 100 per page 795 / 880, class resolved 714 / 800, not
  reassessed 706 / 792, source website 782 / 958, limitations 721 / 778, search 778 / 846, severity sort page 3
  809 / 864, title sort 799 / 871, combined 736 / 898, counts only 819 / 1,037; concurrency p95 3: 1,296, 5: 1,231,
  10: 2,141. Cold first call after a database restart 2,011 ms. Isolation `not_found`. Target (warm p95 ≤ 1.5 s) met.
- E2E 152/152 (3 workers; the intermittent mobile timeout did not recur). Layout harness 6/6 (desktop, tablet,
  mobile × light, dark; screens incl. `compare`, `compare-drawer`), screenshots reviewed.
- Deno checks: all five functions pass (start-analysis prints a peer-dependency warning only).
- Recorded three-page integration (local fake provider, zero Firecrawl credits): succeeded in 17 s; frontier, pages,
  robots, usage and provider requests identical to the earlier recorded run; 5 findings (canonical 3, content 2);
  `audit_history` for it: engine `v2`, manifest `recorded`, 1 skipped page (`budget: 1`), 0 limitations.
- Secret scan: tracked clean; history scan reports only the known findings of `944cd29` and `73d565a`.

## M4.8d as built: comparison detail, cache, History (plan §3.5, §5)

- **Panel** (`ComparisonDetail`, `?item=<fingerprint>`, shareable; Escape and back close it): baseline → current
  (each side's state and rule version, the class and its meaning); the explanation, which is the server's own
  basis or reason in words (`comparisonDetailModel.ts`; an unknown code is shown as "Recorded reason: <code>", a
  missing one as "The server returned no reason", never generated); a deterministic next step per class; each
  run's stored finding (masked evidence, affected pages, recommendation) with a link to it in that run's Issues;
  for a finding of one run only, the other run's observation of the same page (fetch, HTTP status, error code) with
  a link to that page.
- **Per class**: resolved → "Evidence of resolution" and the current observation; superseded → the previous
  failure (baseline) and the current failure (the current run's availability findings of that page) apart, "not
  resolved"; not reassessed → "What is missing to reassess it" (the missing observation) and what the current run
  recorded; rule changed → both versions; not comparable new → why the baseline cannot support a comparison and
  what the baseline recorded.
- **Lookup** (`useComparisonItem`): a row already loaded by a list page of the same pair is reused; otherwise one
  request filtered by fingerprint (finds an item on any page). Rows of another pair are never used.
- **Cache**: comparison keys carry project, engine version, both runs and every filter, sort and cursor; 15 min
  stale, 10 min gc, memory only (a new app version starts empty; the engine version is in the key); placeholders
  only within the same pair; cleared with every `audit` key on sign-out, user or organization change.
- **History**: skipped pages with reasons (M4.8b), findings and limitations separate, "Compare analyses" and
  "Compare with previous". Trends stay deferred: no chart connects observations of different runs.
- **Tests**: unit (`tests/audit-compare-detail.test.tsx`: explanations, each class's panel, links to the original
  findings, item lookup beyond the first page, unknown item, cached row reuse, no cross-pair reuse), E2E (open from
  a row, both failures and links, Escape, back, shared link to an item beyond page 1, unknown item), layout
  harness screen `compare-drawer`.

## M4.8c as built: comparison explorer (plan §3.4)

- **`ComparisonExplorer`** below the summary: source switch (native radio group, website findings by default, the
  limitations option and its exact count always visible; when limitations are hidden a note says how many match,
  with "Show analysis limitations"), search (title, rule, masked page address; sent once typing pauses), sort
  (class, severity, title), chips for the seven classes (exact counts under every other filter), severity and
  category, "Reset filters". Every filter is applied by the server to the whole comparison; all of them live in
  the URL (`cclass`, `cseverity`, `ccategory`, `cq`, `csource`, `csort`) and survive refresh and back.
- **Rows** (`ComparisonTable`, the Issues table pattern: table from 1280 px, cards below): class in words, title,
  rule, masked page address (or "Site-wide"), severity, and per side present / the class's wording ("Not detected",
  "Different failure", "Not reassessed"), rule version, evidence level and a non-website attribution. Addresses
  are text, never links to the site.
- **Pages**: server cursor pages of 25 with "Showing a–b of n matching changes" (exact total) and "Page n of m"; a
  stale cursor returns to page 1. The overview and the explorer's first page share one request (same cache key).
- **Tests**: unit (default source and counts, hidden-limitations note, URL filters reach the server, no-match
  reset, rows), E2E (keyboard source switch, class and severity filters in the URL, refresh, reset, server pages,
  search request count, back restores the filters) at desktop, tablet and mobile.

## M4.8b as built: /audit/compare inside Analysis History (plan §1, §3.1–§3.3)

- **Route** `/app/p/:project/audit/compare` is part of Analysis History: the History tab stays selected, no sidebar
  module, no new tab. History gains "Compare analyses" and, per finished run that has an earlier finished run of the
  same scope in the loaded history, "Compare with previous" (accessible name names both runs).
- **Pair** (`comparePair.ts`, `compareParams.ts`): URL `?base=&current=` (shareable; filters, sort and the opened item
  live there too). Without a pair the latest finished analysis and its previous finished analysis of the same scope
  are proposed and written to the URL (`replace`). History pages are loaded until an explicit run is found. An
  explicit pair is never replaced: unknown run → "not found" without saying whether it exists elsewhere; reversed
  order → explained with a "Swap" action; different scopes, rule manifests or engine versions → the server's
  reason; a run with no partner → explained. Fewer than two eligible runs → an empty state that names the latest
  run and offers the newest pair of the other scope when there is one.
- **Selectors** (`ComparePairPicker`): baseline and current lists only offer finished runs of the same scope, the
  baseline strictly older; changing either keeps chronological order.
- **Run facts** (`CompareRunBand`): per side the date, scope, pages fetched / not fetched / skipped (reasons),
  partial flag, engine version and manifest source; "not recorded" when the run did not store a value, never 0.
  Coverage of the comparison (`limitationText`): a partial or failed-page side is stated, never presented as
  equivalent coverage.
- **Summary** (`ComparisonSummary`): all seven classes with exact counts under the current filters, each a toggle
  (class filter); copy says what each class does and does not mean (resolved needs affirmative evidence;
  superseded and not reassessed are never called fixed). No improvement percentage, no score, no chart.
- **History**: skipped pages with reasons per run; website findings and limitations stay separate.
- **Tests**: unit (`tests/audit-compare.test.tsx`: URL parsing and writing, pair resolution incl. mixed scopes, empty
  state, class copy, server reasons), E2E (`audit-compare.spec.ts`: History entry, default pair written to the URL
  with one comparison read and two overview reads, invalid pair kept with a swap action, unknown run not found, no
  horizontal overflow at desktop / tablet / mobile), layout harness screen `compare`.

## M4.8a as built: comparison data layer (plan §2, §7, §8)

Migration `20261216090000_audit_compare_v2.sql` (forward-only, local only).

- **`audit_compare` v2**: the `paired` CTE is `MATERIALIZED` (the reassessment ran about three times per unmatched
  finding before). Classification code is unchanged (same helpers, seven classes incl. `superseded`, same reasons
  and bases). New: filter `q` (title, rule id, the finding page's masked URL; never an original URL), filter `source`
  (`website`: either run attributes the finding to the website; `limitations`: either run does not, so an attribution
  change appears in both), filter `fingerprint` (1–50 digests: the item a shared detail link names), `p_sort`
  (`class` default, `severity`, `title`; bound into the cursor), item fields `base_page_id`, `page_id`,
  `other_page_id` (a finding of one run only: the page with the same address in the other run, e.g. the page now
  failing differently), `base_evidence_level` / `evidence_level`, `runs.*.scope` / `engine_version`, and counts
  `matched_by_class` (each class under every active filter except class) and `matched_by_source` (under every filter
  except source). `by_class`, `reasons`, `total` keep their meaning.
- **Signature**: `p_sort` added last with a default. The six-argument function is dropped first, so exactly one
  `audit_compare` exists (no ambiguous overload for PostgREST or positional callers); grants re-created explicitly
  (`authenticated`, `service_role`); security invoker under RLS unchanged; the privilege inventory updated.
- **`audit_history`** (same signature): `engine_version`, `rule_manifest_source` (null when not recorded; homepage
  runs `homepage_v1`), summary `pages_skipped` and `skipped_by_reason` (null for summaries written before skip
  reasons were recorded, never `{}`; a run without a summary has `summary: null`, no zeros).
- **Client**: optional schema fields (older servers still parse), `getComparison` sends `p_sort` and the new filters,
  `useComparison` (key `['audit', project, 'compare', engine, base, current, input]`; 15 min stale time, 10 min gc,
  memory only; engine `compare-v2` to bump with any classification change; the previous result stays on screen only
  while another page or filter of the SAME pair loads, never across a change of either run, project or engine).
  Sign-out, user switch and organization switch clear it with every `audit` key (`src/lib/session.tsx`).
- **Equivalence (complete result sets)**: `scripts/bench/audit-compare-equivalence.sql` compares the committed v1
  function (rebuilt from `20261210090100`) with v2 on the benchmark seed: every compatible and incompatible pair of a
  project (site and homepage), 11 filter sets each (every class, severity, category, combined), all rows in order,
  plus `matched_by_class` / `matched_by_source` against the class- and source-filtered totals. Three passes: the
  seed; derived cases (60 superseded failures with our own 500, 80 changed rule versions, 40 provider-attributed
  findings); a partial current run with a baseline without manifest. 627 calls, 741,535 rows: 0 differences,
  0 count mismatches (derived classes: new 2,646, resolved 2,102, persistent 12,120, superseded 60, rule changed 80,
  not reassessed 888, not comparable new 404).
- **Performance** (300 × 300, 18,300 classified rows, through PostgREST with RLS, 15 iterations after 2 warm-ups,
  `scripts/bench/audit-compare-bench.mjs`): warm run p50 / p95 first page 744 / 842 ms, next page 744 / 815, page 5
  756 / 827, 100 per page 764 / 919, class resolved 674 / 710, not reassessed 664 / 703, source website 731 / 769,
  limitations 652 / 757, search 739 / 878, severity sort page 3 765 / 821, title sort 745 / 807, combined filters
  674 / 722, counts only 964 / 1,344; concurrency p95 3: 1,309, 5: 1,457, 10: 3,218 ms. Cold (database container
  restarted just before): first call 3,004 ms; the first scenarios of that run stayed elevated (p95 up to 1,925 ms)
  while the cache warmed, the later ones matched the warm run. In-database A/B in one session (12 alternating calls,
  `authenticated`): v1 p50 1,903 / p95 2,323 ms → v2 890 / 1,076 ms. Target (warm p95 ≤ 1.5 s): met. Isolation:
  another tenant gets `not_found`. Measured on this machine (12 CPUs, 7.4 GB RAM, ~0.9 GB free); HTTP timings vary by
  ±40 % here.
- **Tests**: pgTAP 858 (was 805; `audit_compare_test.sql`: classes unchanged, exact item keys, page ids per run,
  `other_page_id`, evidence levels, counts under the other filters, source, search (rule id, masked URL, literal
  wildcards, case), fingerprint lookup and validation, sort and cursor walks, cursor bound to sort and search,
  existing six-argument callers (positional and named), exactly one function, anon refused, partial-run limitation,
  masked URL with a secret query value (not in the result, not searchable), cross-project and mixed-tenant pairs
  `not_found`, history fields and not-recorded values, history isolation); HTTP probes 10/10 (new comparison probe:
  masked, page ids, sort through PostgREST, search for a secret finds nothing, fingerprint lookup, malformed
  fingerprint 400, other tenant and mixed project `not_found`, anon refused, history masked); unit (contract, optional
  fields, sent filters, cache keys and the same-pair placeholder rule).
- **Local environment note**: Windows reserved TCP 54229–54328 (WinNAT) after a Docker restart, so the local stack
  ran on 553xx for this session through an uncommitted `supabase/config.toml` edit; nothing in the repository depends
  on the port.

## M4.8 plan and comparison performance (Parts B–E)

Plan: `docs/architecture/m4-8-comparison-plan.md` (navigation, layouts, class and evidence mapping, API gaps, one
proposed migration, coverage semantics, security, tests, submilestones M4.8a–d, seven decisions). Measured on the
seeded 300 vs 300 comparison (18,300 rows, 15 iterations through PostgREST): first page p50 2,054 ms / p95 2,650 ms;
every page, filter and limit costs the same because each call classifies every row. Root cause: the `paired` CTE is
not materialized, so the reassessment runs about 3 times per unmatched finding (1,145 `site_reassessment` calls for
400 findings). Materializing it gives identical results and p50 899 ms / p95 1,031 ms (10 concurrent p50 4,316 →
2,053 ms); measured on a temporary local copy only at the time. The plan was approved on 2026-12-05 and the fix
shipped in M4.8a (above).

## M4.8 Part A as built: final M4.7 safeguards (link coverage terms, truncated addresses)

Reproduced before the fix (unit render against `8c9397b`):
- A robots-blocked target reached through a redirect (`requests = 1`; `observe.ts` checks robots before every hop) read
  "robots.txt disallows the target, so it was not requested." next to "Requests sent 1".
- The Links summary said "1 not checked" (server `unchecked`: open, unchecked, budget_skipped) while the "Not checked"
  filter chip said 2 (it also holds `out_of_scope`). "recorded" and "planned" were the same number under two names.

Changes:
- Migration `20261215090000_audit_link_requested.sql`: `audit_run_overview.link_targets.requested` = planned targets
  with `requests > 0` (attempts; the SSRF-safe fetcher refusing before connecting also counts). Additive, same body
  and grants otherwise; the column was already member-readable. pgTAP asserts it.
- Outcome explanations depend on whether a request was attempted (`linkExplanation`): robots_blocked, out_of_scope
  and budget_skipped never say "not requested" for a target with request attempts. "Requests sent" is now
  "Request attempts".
- The Links tab shows the stages from exact counts (`linkCoverage.ts`): eligible, eligible but not planned, planned,
  requested, planned but not requested, confirmed broken, not checked (the same set as the filter chip). A stage the
  run or an older server did not record reads "Not recorded", never 0. Discovered links before deduplication are not
  stored and are said not to be counted.
- Overview: "Planned internal link targets by outcome"; Indexability: "Link targets blocked by robots.txt (the target
  or a redirect from it)".
- Truncated addresses: no defect found (server cuts end in "…", `PageUrl` links only unmasked http(s) values);
  regression test renders the final URL, redirect hop, canonical, hreflang and link target with server-style cuts.

Validation: typecheck, unit 532, build, pgTAP 805 (clean reset), HTTP probes 9/9, E2E 125/125 (one mobile M4.6
read-budget test timed out once under load and passed on the two reruns).

## M4.7f as built: Indexability, History, cross-tab navigation, final validation (plan §3.5, §3.6)

- **Indexability tab** (`/audit/indexability`, sixth tab): the statement "Technical indexability is not proof of
  Google indexing" (Search Console is not connected and not added); pages by state (each row opens Pages with
  `pindex`); reasons per page in plain language (`non_2xx_status` and `other` as grouped by `reason_key`; a page
  with several reasons counts under each); canonical-link breakdown; robots.txt (file status, pages not crawled
  because of robots, linked pages blocked → Links `outcome=robots_blocked`, findings "blocked by robots but
  linked"); a paginated non-indexable page list with reasons that opens the page panel; related website issues
  (indexability, canonical, hreflang, structured data) with counts linking to filtered Issues. Homepage runs show
  "collected only in a full-site analysis". No database change (all from `audit_run_overview` and `audit_pages`).
- **Cross-tab navigation**: Overview coverage rows (HTTP status, indexability, link outcome) open the filtered
  Pages or Links list (`DistributionBar` `hrefFor`); `OverviewTab` takes `pagesHref(filters)` and
  `linksHref(groups)`; every destination keeps `?run=`.
- **History**: website issues and limitations apart (`findings_total` counts website findings only), pages fetched
  and not fetched, "Partial crawl" (site runs, from fields `audit_history` already returned; client schema only).
  Skipped pages are not in the history payload; they stay on each run's Overview. Header: "Viewing run #… ·
  Change" opens History.
- **Responsive / accessibility**: the six-tab strip keeps the current tab in view on narrow screens (strip only);
  robots counts have link text for screen readers; `dl` content valid.
- **Tests**: unit 526 (new `tests/audit-indexability.test.tsx`; shared `tests/helpers/render-audit.tsx`); layout
  6/6 with an Indexability screen; E2E 125/125 (Indexability → page panel, Links, Pages; homepage state; six tabs by
  keyboard keep the run; Change → History; current tab in view; reads per tab); real-data spec covers all six tabs.
- **Reads per tab** (site run, after the runs summary): Overview 2, Issues 3, Pages 2, Links 2, Indexability 2,
  History 1.
- **Final validation (2026-12-04)**: typecheck, unit 526/526, build, pgTAP 805, HTTP probes 9/9, layout 6/6,
  E2E 125/125, Deno checks (5 functions), secret scan (tracked: clean; history: only the known `944cd29` /
  `73d565a` / `0f060f5` entries). Recorded 3-page integration crawl (fake Firecrawl, zero credits): identical to
  the reference run on every compared field; the M4.7 RPCs read it correctly (`audit_link_target` included).
  Benchmarks (20 iterations, 0.8 GB free RAM, ±40% noise here) at 300 pages p50: overview 26 ms, facets 61 ms,
  first findings page 53 ms, link targets 13 ms, one link target 6 ms, non-indexable pages 50 ms, page inlinks
  9 ms; concurrency p95 549 ms; isolation `not_found`. Database reset and E2E snapshot reloaded afterwards.

## M4.7e as built: Internal Links Explorer (plan §3.4)

- **Links tab** (`/audit/links`, between Pages and Analysis History): run totals (targets recorded, with a recorded
  outcome, not checked, eligible / planned), the broken-link rule stated in the UI, outcome-group chips with the
  run's exact per-outcome counts from the overview (labelled as run totals), search (`lq`), sort (`lsort`
  address / outcome), cursor pages of 25. Table from 1024 px, cards below. Groups map to stored outcomes
  (`outcomesOf`); the server filters them (`audit_link_targets`). URL state: `target`, `lq`, `outcome`, `lsort`.
- **Broken means confirmed**: only `confirmed_broken` (two 404/410 answers at least 30 s apart, enforced by the
  database) carries the critical colour and the word "broken". 401/403 (access restricted), 429 (rate limited),
  5xx and timeouts (temporarily unreachable), robots-blocked, not checked and inconclusive are neutral and their
  explanations say they are not broken links. An unknown future outcome shows as inconclusive.
- **Target panel** (`?target=<check id>`): outcome with explanation, stored error code in plain language, HTTP
  status, masked final address, broken-after-redirect, requests and observations, paginated referring pages
  (`audit_link_referrers`) linking to the page panel, and "website issues of this kind" for groups with a rule.
  Masked addresses are never links.
- **Overview**: the Confirmed broken links tile now opens `/audit/links?outcome=confirmed_broken` (was a filtered
  issue list until this tab existed).
- **Database**: one new invoker RPC `audit_link_target(project, run, check_id)` (migration
  `20261214090000_audit_link_target.sql`), the projection of one list item; added to the privilege inventory
  and ADR 0005. pgTAP covers values, exact keys, masking, unknown id, other run, other tenant and anon refusal.
- **Shared filter controls** (`FilterControls.tsx`) now serve both the Pages and Links filter bars.
- **Tests**: unit 520 (new `tests/audit-links.test.tsx`: no non-confirmed outcome is called broken or styled
  critical, group mapping and exact counts, URL round-trip and malformed values, error-code copy, target panel,
  tab rendering, tile destination, homepage "not checked"); a fixture site run with every outcome group
  (`tests/fixtures/audit-link-fixtures.ts`, E2E scenario `site`); pgTAP 805; HTTP probes 9/9 (new: one target is
  masked for members, `not_found` across tenants, refused to anon); layout harness 6/6 with links and target
  screens; E2E 113/113 (tile → confirmed broken targets → referrer → page panel → back; restricted / unreachable
  never called broken; homepage run says links were not checked). Typecheck, build, secret scan pass.

## M4.7d as built: Pages and page intelligence (plan §3.3)

- **Pages list**: filters in the URL with a `p` prefix so they never mix with issue filters (`pq`, `pstatus`,
  `pindex`, `psitemap` in/out, `pfindings=1`, `psort` url / http_status / findings / words; `pageModel.ts`). All
  applied by `audit_pages` on the server. Option counts are the run's totals from the overview and are labelled as
  such (not recomputed under other filters). Columns: masked URL (the row's link to the panel) + title, HTTP (or
  "Not fetched"), indexability, depth, words, internal / external links, findings (+ site-wide), sitemap; cards
  below 1024 px. Page-panel links keep the pages filters.
- **Page panel** (sheet `max-w-2xl`): Fetch (status or error code with cause, final URL, masked redirect chain,
  click depth, sitemap), Metadata (title / description with character counts, `lang`), Headings (outline, H1
  count, skipped level flagged), Indexability and canonical (state, each stored reason in plain language,
  canonical kind and masked target, "technical signals, not search engine index status"), Links (counts, pages
  linking here with a paginated `audit_page_inlinks` list and occurrences), Content (words and their source),
  Language versions (first 50 masked alternates, stored total, invalid declarations not stored, 200-entry cap
  note), Structured data types (allowlisted names; unrecognised ones counted, never shown), findings on the page
  and site-wide findings listing it, Signal collection (every family).
- **Observation states** (`ObservedValue`, `ObservationBadge`): Measured, Truncated, Unavailable, Not checked, with
  their meaning as text for screen readers. A page that was not fetched never shows a measured value; homepage-only
  pages say what was not checked. Masked addresses stay text.
- **No database change.** Benchmark cases added for the new page filters and sorts (run with M4.7f's final
  benchmarks).
- **Tests**: unit 511 (new `tests/audit-pages.test.tsx`: query mapping, prefixed URL round-trip, reasons, states,
  site page rendering incl. hreflang / structured data limits, homepage "not checked"); layout harness with a
  site-page panel of long masked values (6/6, no overflow); E2E 107/107 (pages filters survive refresh and the
  panel round-trip, reset). Typecheck, build, secret scan pass.

## M4.7c as built: Issues explorer (plan §3.2)

- **Filters in the URL** (`auditParams.ts`): `q`, `severity`, `category`, `source` (website / limitations; absent =
  All), new `origin` (page_rule / site_rule), `rule` (server id pattern, at most 50 = the server list limit) and
  `evidence` (server levels). Malformed values are dropped. Every filter is applied by the server to the whole result
  set (`findingQuery`), never to a loaded page; cursors stay out of the URL.
- **Exact counts** (`useFindingFacets`, key `['audit', project, 'facets', run, filters]`): `audit_finding_facets`,
  disjunctive (each dimension counted under the other filters). The client schema now reads the facets' `snapshot`
  so live runs re-read counts. One filter change = 2 audit reads (findings + facets), asserted in E2E.
- **Layout**: filter rail at ≥ 1280 px (`FacetRail`: severity, evidence level with "What the levels mean", category,
  where (site runs: any / one page / site-wide), rule (top 8, "Show all n rules")); below 1280 px the same rail in a
  left sheet (`FilterSheet`, "Filters (n)", footer "Show n findings"). Native checkboxes and radios with legends.
  `SourceSwitch`: Website issues / Analysis limitations / All with counts (native radios, arrow keys). Removable
  active-filter chips; "Reset filters" keeps the source and sort.
- **List** (`FindingTable`): table from 768 px (issue + rule name, severity, category from 1024 px, evidence level,
  masked location as text), cards below. "Showing a–b of n matching findings" (`aria-live`). Stored vs omitted:
  "n website issues · m analysis limitations stored", plus a notice when site-wide findings were detected but not
  stored (from the overview summary).
- **Detail panel**: evidence level and its meaning, "Pages linking to it" for link rules (the pages containing the
  link), otherwise "Affected pages"; recommendation from the deterministic rule.
- **Overview tile**: "Confirmed broken links" now opens Issues with `rule=links.internal.broken,
  links.internal.redirects_to_broken&evidence=confirmed` (moves to Links `outcome=confirmed_broken` in M4.7e).
- **No database change.** Benchmarks (`audit-bench.mjs`, 20 iterations, local stack; noisy ±40 %): at 300 pages /
  15,250 findings, facets p50 48 ms, facets with evidence + origin + rule 43 ms, findings with an evidence filter
  28 ms (next page 38 ms), first findings page 50 ms; at 100 pages all ≤ 22 ms. Tenant isolation: not_found.
- **Tests**: unit 505 (new `tests/audit-issues.test.ts`: query mapping, facet request, source counts, rule
  options, stored counts, reset, link-rule titles; URL round-trip with the new params and the 50-rule cap;
  integration: disjunctive counts, evidence / rule / origin filters); layout 6/6; E2E 104/104 (rail or sheet by
  viewport, exact option counts, chips, keyboard source switch, read count). Typecheck, build, secret scan pass.

## M4.7 Overview refinement (Part B, after review of `241146c`)

- **Analysis coverage summary** (`CoverageSummary.tsx`): one section replaces the repeated notices. Partial-analysis
  and not-fetched warnings stay visible at the top (`role="note"`), followed by the run facts and what was stored
  (pages fetched / not fetched / skipped, page and site-wide findings, limitations listed apart).
- **Contrast**: secondary text in the audit feature uses `--text-secondary` (about 6.3:1 light, 8.4:1 dark) instead
  of `--text-muted` (about 3.3:1); small footnotes raised to 12 px.
- **Fix first**: one link per row (one tab stop, Enter opens the finding dialog), compact two-line rows with a
  fixed-width severity column. Below `sm` only 3 rows show, with a full-width "View all N website issues" action.
- **Navigation**: severity counts and category counts link to the issue list filtered to them (rows with zero are
  not links). The broken-links tile reads "View broken links"; until the Links tab exists (M4.7e) it opens website
  issues in the Links category.
- **Mobile**: KPI tiles in two columns; "Website issues by category" and "What this analysis could not assess" are
  native `<details>` sections (`ResponsiveSection.tsx`, `useMediaQuery.ts`), open at ≥ 768 px and collapsed below;
  the person's own toggle wins. Chevron animation respects reduced motion.
- **Tests**: unit 497 pass; layout harness 6/6 (no horizontal overflow, desktop/tablet/mobile, light and dark);
  E2E 101/101 including keyboard opening of a Fix first row and category → filtered issues. Typecheck, build and
  secret scan pass. No database change.

## M4.7 corrections (review of `da92ddc` / `241146c`, before M4.7c)

Migration `20261213090000_audit_evidence_levels.sql` (forward-only, local only).

- **Evidence levels on the server**: `audit_internal.rule_levels` (39 rules: the 38 site-run rules and the
  homepage-only `links.internal.none`) and `audit_internal.evidence_level(attribution, level, required, evidence)`.
  `audit_findings` and `audit_finding` return `evidence_level`; `audit_findings` and `audit_finding_facets` accept
  the filter `evidence` (confirmed, observed, advisory, limitation, unrated) and apply it to the whole result, so
  cursors walk only matching rows (cursor bound to the filter). Defect fixed: list items carry no evidence, and the
  client returned "Confirmed" for broken-link rules whenever evidence was absent. **Behaviour change**: "Confirmed"
  now means seen on two checks at least 30 seconds apart (the worker's own wording) and is possible only for
  `links.internal.broken`, `links.internal.redirects_to_broken`, `canonical.points_to_non_200` and
  `international.hreflang_target_unavailable` when the evidence records `observations: 2`; missing, nested or
  non-numeric evidence never confirms. Single-response availability rules (`availability.not_found`, `server_error`,
  `http_error`, `fetch_failed`) are now "Observed". The client catalog keeps names and explanations only.
- **Disjunctive facets**: each `by_*` dimension of `audit_finding_facets` counts the rows matching every other filter
  (its own ignored), so a filter rail shows what another choice gives; `total` applies every filter and equals the
  list total. New `by_evidence_level`.
- **Structured-data types**: a maintained allowlist of schema.org names replaces the naming-pattern check;
  unrecognized names are not returned, only counted (`structured_data_types_unrecognized`, column-granted).
- **Hreflang**: codes checked as the extractor checks them (lower case, 2–8 character subtags, at most three),
  each masked `href` capped at 300 characters; `audit_page` returns at most 50 alternates plus `hreflang_total` and
  `hreflang_invalid` (declarations rejected by the extractor, not stored); extractor truncation stays in
  `truncated_fields`. Display columns recomputed (`ALTER COLUMN … SET EXPRESSION`).
- **Tests**: pgTAP `audit_evidence_levels_test.sql` (new), inventory extended to `audit_internal` tables, facets
  expectation updated; unit (contract: level required and validated, filter sent to the server; migration rows equal
  the catalog; only repeated-observation rules can be confirmed); HTTP probes (level filter and facets, other tenant
  `not_found`, `rule_levels` not exposed, unrecognized types counted).
## M4.7b as built (plan §3.1, §7–§9)

- **Overview** (`OverviewTab.tsx` and new components, each under 200 lines): run strip (run, scope, finished,
  duration, robots.txt, sitemap URLs, partial marker; "Not checked" where a run did not collect a value); coverage
  notices above the figures; four tiles (pages analysed with not-fetched / skipped, website issues, analysis
  limitations, confirmed broken links), each linking to the list it counts (`/issues?source=…`,
  `?category=links`, Pages); "Fix first": the 8 most severe website findings in server order with severity, rule
  name, evidence level and masked location; severity and category breakdowns; crawl coverage as three labelled
  bars (HTTP status classes, indexability, link-check outcome groups; bars `aria-hidden`, every count in a list);
  "What this analysis could not assess" (skipped pages by reason, failed pages by attribution, unconcluded link
  checks, truncated sitemap, omitted site findings, site rules that did not run with their reason).
- **Not available vs zero (decision 6)**: homepage runs show "Not available" with the reason for broken links,
  link checks and skipped pages, never 0; a site run without a stored summary does the same. Model:
  `overviewModel.ts` (`Measured<T>`), only from exact server counts.
- **Masked URLs (decision 4)**: `PageUrl` renders a URL containing `***` as text with a note (tooltip and screen
  reader), never as a link. Page sheet copy corrected: internal link targets are stored for checks, not shown.
- **Charts (decision 5)**: CSS bars, no dependency. Bar tones checked with the dataviz palette validator: the four
  status tones used (success, low, medium, critical) pass separation in light and dark; contrast below 3:1 for
  success and medium in light mode is covered by visible labels and counts. The existing severity tokens (critical
  next to high, ΔE 8.2) are below the validator's normal-vision floor; the severity bar keeps them (app-wide
  tokens, out of scope) with labels and counts beside every segment.
- **Not in M4.7b**: tab set and labels (Links, Indexability; renaming) come with M4.7e/f; Issues, Pages and History
  are unchanged.

## M4.7a as built (plan §6, §11; ADR 0005)

Migration `20261212090000_audit_dashboard_projections.sql` (forward-only, local only). No screen changes.

- **Overview distributions (decision 1a)**: `audit_run_overview.pages` gains `by_indexability` (`not_collected` for
  pages without a value), `by_indexability_reason` (pages per reason; `noindex_meta_rendered`,
  `noindex_meta_source`, `noindex_header`, `canonical_points_elsewhere`; every `http_status_NNN` grouped as
  `non_2xx_status`; any other stored value counted as `other`, never passed through), `by_canonical_kind` and
  `in_sitemap`, from one pass over the run's pages. `audit_pages` items gain `indexability_reasons`. Additive.
- **Incoming internal links (decision 1b)**: `audit_page_inlinks(project, run, page, cursor, limit)`, security
  invoker under RLS, the same response shape and cursor rules as `audit_link_referrers`; matches exactly what
  `calculate_internal_inlinks` counts (internal links from other pages), so its total equals `inlinks_internal`.
- **Hreflang and structured-data projections (decision 3)**: stored generated `hreflang_display` and
  `structured_data_types_display` (masked / allowlisted, bounded), column grants to `authenticated` only; returned
  by `audit_page` with `truncated_fields`. Raw columns stay unreadable.
- **Client**: schemas for every new and existing overview / page field (`auditSchemas.ts`; link and comparison
  contracts moved to `auditLinkSchemas.ts`), `getPageInlinks`, `getLinkReferrers`, hooks and query keys under
  `['audit', projectId, …]`; rule catalog for all 38 executed rules plus the homepage rules with evidence levels
  (`catalog/`), `evidenceLevels.ts` (catalog level × attribution × evidence: non-website attribution is a
  limitation; a broken link is confirmed only when its evidence records two observations; unknown rules get no
  level), `linkOutcomes.ts` (labels, groups, explanations; only `confirmed_broken` is called broken).
- **Security**: privilege inventory updated (two columns, one function); pgTAP `audit_dashboard_test.sql` (28:
  values, reason allowlist, masking, raw columns refused, cursor walk and binding, tenant isolation, anon refused);
  HTTP probes extended (raw hreflang / types refused, masked projections, inlinks masked, other tenant
  `not_found`, anon refused).
- **Performance** (benchmark seed, same session A/B under RLS): overview +0.3 / +0.6 / +0.9 ms at 10 / 100 / 300
  pages (19.6 ms server time at 300); `audit_pages` unchanged (43.2 vs 43.4 ms, status filter + search, 300
  pages). Through PostgREST: overview 23.5 ms p50 at 300 pages (budget 50 ms); incoming links of a page with 284
  referrers 6.9 ms p50 (100 per page 9.3 ms); non-indexable page list 44.3 ms. HTTP timings on this machine vary by
  ±40% between runs under memory pressure (7.4 GB), so only the in-database A/B is used for before / after.

## M4.6.1 final safeguards (review of `ba66e7c`; architecture §15.9 "Final safeguards", ADR 0005)

Migration `20261211090000_audit_final_safeguards.sql` (forward-only). Every defect below was reproduced first: 25
new pgTAP assertions failed on `ba66e7c` while every control case passed.

| # | Defect on `ba66e7c` | Fix |
|---|---|---|
| 1 | `mask_segment` left percent-encoded (`%40`, `%2540`) and full-width `@` e-mail addresses, grouped keys (`AB12-CD34-EF56-GH78`) and letters-only random-case tokens unmasked | Matched without decoding (malformed encodings cannot fail); grouped-key and random-case rules |
| 2 | `mask_text` masked only absolute URLs: relative references (`/reset?token=…`, `./…`, `../…`, `reset?token=…`, `href=/a?…`) in descriptions, recommendations and nested evidence were shown as stored; the replace pass could leave a longer URL unmasked | One-pass masking of every URL and relative reference |
| 3 | Availability restored by any status below 400: unresolved 301, own request stopped at 302, 103, provider 304 | Only 2xx restores; 1xx/3xx is `not_reassessed: status_inconclusive` |
| 4 | Link removal accepted while a page of the newer run answered 503 or 401, failed (with `partial` unset), or in-scope URLs were left at the depth limit (not counted in `partial`) | Coverage complete only if every page is fetched and 2xx with links collected or 404/410, and nothing was skipped at the depth limit |
| 5 | The JWT masking fixture was the split public sample token | Generated at test time from random claims (`alg: none`); the secret scanner is unchanged |

Display columns recomputed with `ALTER COLUMN … SET EXPRESSION` (benchmark seed: migration 34.1 s, findings rewrite
25.2 s vs 21.6 s with the old functions). Reads unchanged. Behaviour change: comparisons now report
`link_coverage_incomplete` instead of `links_removed` whenever any page of the newer run yielded no links, and
`status_inconclusive` instead of a restoration for 1xx/3xx observations. Heuristic-masking limits are unchanged and
documented (ADR 0005): text masking covers URLs and references only; bare tokens and e-mail addresses in page text
are shown as stored.

## M4.6.1 as built (architecture §15.9, ADR 0005)

- **Read boundaries**: table-level `SELECT` revoked from browser roles on every analysis table and `projects`;
  explicit column allowlists granted; internal crawl tables (robots, configs, images, entities, questions, headings,
  structured data, provider usage, budget reservations) unreadable. Read RPCs stay `security invoker` under RLS; no
  `security definer` function and no new role. Masked `*_display` columns are generated at write time; originals stay
  for `service_role` (worker, matching, fingerprints).
- **Strict masking**: every query value `***` (no exceptions), credentials and fragments removed, token-like path
  segments `***`, every URL in descriptions, recommendations, evidence (values and keys) and comparison items masked.
- **Default privileges**: objects created later by the migration role are private (tables, sequences, functions in
  `public`; function `EXECUTE` for `PUBLIC` everywhere). The required permission pattern is in CLAUDE.md and ADR 0005.
- **Comparison evidence**: website-attributed availability needs our own request; different failures are
  `superseded`; provider-only 2xx no longer resolves broken links or declared targets; link removal needs complete
  run-wide link coverage; robots needs an affirmative post-check state; sitemap-based rules (noindex in sitemap,
  orphans) need the page still listed in a complete read; attribution changes are reported and counted.
- **Tests**: `audit_privileges_test.sql` (37: exact inventory, masking, defaults, roles, statistics), 32 new
  comparison assertions in `audit_compare_test.sql` (51 → 83, inlining guards included), `tests/security/audit-boundary.test.ts` (HTTP probes
  against the local PostgREST, `npm run test:security`).

### Permission matrix (browser role `authenticated`; `anon` has no table, column or function privilege)

| Table | Readable columns | Not readable (examples) | Writes |
|---|---|---|---|
| `analysis_runs` | ids, scope, limits, status, stage, counts, error code/message, timestamps, partial, engine, robots status, sitemap counts, rule manifest | — | none |
| `analysis_run_summaries` | all aggregate columns | — | none |
| `analysis_pages` | ids, status, title, meta description, headings, counts, depth, source, fetch status/error, canonical kind, indexability, lang, signal status, content stats, failure attribution, `*_display` (M4.7a: also `hreflang_display`, `structured_data_types_display`; M4.7 corrections: `structured_data_types_unrecognized`), `url_hash`, `url_key_hash`, `canonical_hash`, `hreflang_hashes`, `own_http_status` | `url`, `normalized_url`, `final_url`, `canonical_url`, `redirect_chain`, `hreflang`, `structured_data_types`, `social`, `head_source`, `meta_robots`, `x_robots_tag`, `content_hash`, `simhash` | none |
| `analysis_findings` | ids, rule, version, category, severity, title, scope, subject (hash), fingerprint, attribution, origin, `*_display` | `description`, `recommendation`, `evidence` | none |
| `analysis_finding_pages` | all (ids) | — | none |
| `analysis_url_checks` | ids, `url_hash`, status, method, attempts, error code, state, outcome, requests, `url_display`, `final_url_display`, `observation_count` | `url`, `final_url`, `observations`, `lease_key` | none |
| `analysis_page_links` | ids, `page_id`, `to_url_hash`, `is_internal`, `occurrences` | `to_url`, `anchor_text`, `rel` | none |
| `analysis_crawl_urls` | ids, `url_hash`, source, status, skip reason, `in_sitemap` | `url`, `normalized_url`, `lease_key` | none |
| robots, configs, images, entities, questions, headings, structured data, `provider_usage`, `crawl_budget_reservations` | none | everything | none |
| `projects` | id, organization, name, domain, `normalized_url`, verification status/method/date, last crawl, pages analysed, archived, created | `verification_token`, `business_context` | insert, update (RLS, column grants) |
| `site_verifications` / `verification_audit_log` | unchanged since 2026-11-24 (no token; audit details hold method or a server-generated failure message) | `token` | none |
| `organizations`, `organization_members`, `organization_usage_limits`, `business_contexts` | unchanged | — | organization creation, projects' business contexts |

Executable by `authenticated`: the eleven `audit_*` read RPCs, `create_organization`, `app_private.is_organization_creator`
(RLS helper). Nothing by `anon` or `PUBLIC`. No security definer function executable by `authenticated` in `public`
or `audit_internal`.

### Reproduced defects (each confirmed before the fix)

| # | Defect | Reproduced | Fix |
|---|---|---|---|
| 1 | Members could read original URLs, evidence, link targets, observations, lease keys, robots files, provider rows | M4.6 database: `has_column_privilege` true for each; 22 tables with table-level `SELECT` | Column allowlists |
| 2 | `projects.verification_token` readable despite the 2026-11-24 column revoke (a table-level grant overrides it) | M4.6 database: `has_column_privilege(..., 'verification_token', 'SELECT')` = true | Table-level revoke, allowlist without it |
| 3 | New migration objects exposed by default (`ALL` on tables to `anon`/`authenticated`, `EXECUTE` to `PUBLIC`) | `pg_default_acl` for `postgres` | Defaults revoked; probe objects in pgTAP |
| 4 | Provider-only 200 resolved a website-confirmed 404; own 404 + provider 500 resolved it | pgTAP case failed on `aff82f1` (`resolved`) | `own_status_not_checked`, `status_still_observed` |
| 5 | 404 → 500 / 403 counted as resolved | pgTAP | `superseded: different_failure` |
| 6 | Attribution change invisible | pgTAP | `base_attribution`, `attribution`, `attribution_changed` |
| 7 | Robots resolved by `out_of_scope` / `non_html` frontier rows (recorded before any robots check) | pgTAP | `robots_allowed` (post-check states only) |
| 8 | Provider-only 200 resolved a twice-confirmed broken link / canonical target | pgTAP | Crawled destination must also answer our own request |
| 9 | Link removal accepted with incomplete run coverage or a link on another page | pgTAP | Run-wide check + `link_coverage_incomplete` |
| 10 | Orphan candidate resolved when the page merely dropped out of a possibly failed sitemap (found in this review) | pgTAP | `sitemap_membership_unverifiable` |
| 11 | First draft doubled comparison latency (helpers no longer inlined) | Benchmark 1.68 → 3.55 s, `pg_stat_xact_user_functions` | Subquery-free helpers; pgTAP inlining guard |

### Not changed / residual (ADR 0005)

- Deterministic URL hashes stay readable (needed by invoker queries); they are not anonymization, and low-entropy URLs
  can be guessed. Responses return only the finding fingerprint (comparison key and cursor).
- Path masking is heuristic; page titles, headings and descriptions are shown as published.
- `supabase_admin`'s defaults still expose objects that role creates in `public` (platform tooling only); the
  inventory test fails on any new exposure.

## M4.6 as built (details, contracts and measurements: architecture §15.8)

- **Read path**: eleven `public.audit_*` RPCs (overview, facets, findings, finding, affected pages, pages, page, link
  targets, link referrers, history, comparison), security invoker under the caller's RLS, `not_found` for anything
  not visible, execute for `authenticated` only. Exact filtered counts, bounded pages (25 default, 100 max), opaque
  bound cursors with no URL content, strict input validation. The browser no longer downloads a run's findings or
  pages; the Website Audit and the project overview's severity summary use these contracts.
- **Comparison**: rule-specific reassessment for every one of the 38 executed rules; `resolved` and `new` need
  evidence about the same subject in the other run, otherwise `not_reassessed` / `not_comparable_new` with a reason.
- **Rule manifest** recorded before any rule runs (partial and failed runs included); homepage v1 manifest verified
  against the M2 engine; none inferred for older site runs.
- **No new index** (every candidate measured; none beyond noise). Query shapes were fixed instead (below).
- Comparison and link-target screens are deferred to M4.7 (their API clients and schemas exist and are tested).

### Approval refinements (2026-12-03 brief) and what was done

| # | Refinement | Done | Tests |
|---|---|---|---|
| 1 | Rule-specific reassessment; manifests | Per-kind requirements (status, page signals, duplicate groups, links, robots, canonical, hreflang, return links, orphans), coverage and finding-limit gates for every site rule, equal requirements for `new`, changed group fingerprints = `group_changed`, unknown manifest = `rule_version_unknown`, base must be older. **Found while testing**: the drafted canonical check compared the declared URL with a hash of its normalized form, so a cosmetically different declaration (host case, port) would have counted as resolved without evidence; now `declaration_unverifiable`. Homepage `availability.http_error` needs an observed status | `audit_compare_test.sql` (51: every class and reason, real-data sanity run on the harness's runs); manifest parity unit test |
| 2 | Security, URL privacy | Direct table access reviewed (below); redaction documented as display minimization; JSON keys redacted too; depth-capped; search and URL sort use the redacted form; cursors carry only ids; no `security definer`; `PUBLIC`/`anon` execute revoked | Cross-tenant: every function and 6 tables; anon refused; writes refused; sort-order oracle; search probe; cursor content; nested and key redaction; grants and definer assertions |
| 3 | Pagination | One NOT NULL sort tuple used identically in `ORDER BY` and keyset, unique id last, NULLS LAST stated; cursors ≤ 400 chars, bound to query type, project, run(s), filters, sort; stale cursor → `INVALID_CURSOR` → UI page 1; UI cursor stack reset on input change; live snapshot: no page count, notice | Walk tests over duplicate sort values (findings, pages, comparison), malformed / foreign / tampered cursors; cursor-stack unit test; pager live/final test |
| 4 | Detail endpoints | No 100-finding cap: page findings and site findings listing a page are paginated lists; affected / referring pages paginated; lists exclude evidence; details return bounded redacted evidence | pgTAP, integration (detail queries requested), UI tests |
| 5 | Performance | Benchmarks per brief incl. combined filters, search, computed sort, URL search, counts and facets, 300×300 comparison, concurrency (3 tenants), plans via `auto_explain` as `authenticated`. Fixes: inlinable helpers, per-run page matching for search (249 → 50 ms), id-only materialization, grouping sets (48 → 22 ms), aggregated page counts, set-based comparison (4.5 s → 1.4 s), `force_custom_plan` (generic plan 22 → 123 ms) | `scripts/bench/*`; plan-cache pgTAP guard |
| 6 | Frontend | Visual design kept; site findings shown; nine categories (homepage runs list only their five); website issues vs analysis limitations (labels, notices, "Source" filter); page vs site-wide findings; stored vs omitted; measured vs not collected; partial crawl notice; cache isolation on user switch and organization change | UI and integration tests; E2E (fixtures and real data) |
| 7 | Validation | All checks below | — |

### Security decisions to review

**Resolved in M4.6.1** with column privileges over generated display columns instead of the definer design proposed
below (ADR 0005). Kept here as the M4.6 record.

- **Kept**: caller-permission RPCs under RLS (approved). RLS is the tenant boundary and is tested per function.
- **Finding**: `authenticated` has table-level SELECT on all 15 `analysis_*` tables (row-filtered by membership). An
  organization member can therefore read stored URLs (with any sensitive query values), evidence, link targets and
  check observations directly through PostgREST. RPC redaction does not prevent that and is not presented as a
  boundary (docs, code comments, and a pgTAP baseline test say so). Values in evidence and redirect data written
  since M4.5c are already redacted at write time; page URLs, link `to_url` and `analysis_url_checks.url` keep the
  published URL (pre-existing, documented).
- **Proposed, not implemented (needs approval as a deviation)**: revoke direct SELECT on the sensitive columns
  (`analysis_pages.url/final_url/canonical_url/redirect_chain`, `analysis_page_links.to_url`,
  `analysis_url_checks.url/final_url/observations`, `analysis_findings.description/evidence`) from `authenticated`,
  and serve them only through narrowly scoped `security definer` functions owned by a dedicated non-login role that
  re-check membership (`organization_members` + `auth.jwt()->>'sub'`) and project/run ownership explicitly in every
  query, return only redacted projections, and are covered by the same isolation tests. Trade-off: definer functions
  bypass RLS, so every check becomes code that must be reviewed and tested; the existing direct table reads of the
  app (runs, projects) are unaffected.

## M4.5c follow-up (review of `7f08f56`; architecture §15.7, "Follow-up")

## M4.5c follow-up (review of `7f08f56`; architecture §15.7, "Follow-up")

| # | Review item | Found | Change | Tests |
|---|---|---|---|---|
| 1 | Near-duplicate clusters | The description implied every page pair was within distance 3; pairs had no total or cap flag | v2 wording (connected through the listed pairs, not every pair similar); `pairs_total`, `pairs_capped`, `grouping` | A-B-C transitive test, cap test |
| 2 | Orphan coverage | Not gated on link extraction, sitemap truncation (not persisted) or the frontier limit (silent) | Skips with `incomplete_link_extraction`, `sitemap_truncated`, `discovery_limit_reached`; robots-blocked pages recorded; `analysis_runs.sitemap_truncated` | 6 unit cases, worker test (11 sitemaps), pgTAP |
| 3 | Broken-link source coverage | Referring pages of crawled 404/5xx pages were not exposed | `links.internal.to_unavailable_page` (one observation, never called confirmed); twice-confirmed rule unchanged | unit, pgTAP snapshot, integration `site-rules` |
| 4 | Canonical / hreflang availability | One generic "unavailable"; 5xx checks inconclusive; one severity | Specific `target_problem`, observations, severity and remediation per problem; specific inconclusive reasons | unit (9 target cases) |
| 5 | Finding limits | Omitted count only per rule in coverage; page vs site findings not separated | `origin` column, totals validated on save, summary `page_findings` / `site_findings_stored` / `_omitted` / `_detected` | unit (300-page overflow), pgTAP |
| 6 | Request timing | — | Documented: dispatch spacing, not network arrival spacing; concurrency and delayed-dispatch tests re-run (pass) | existing |

## M4.5c as built (details: architecture §15.7, rule coverage matrix there)

- **Step 1, final M4.5b safeguards.** Reproduced before the fix: a worker authorized at t0 that stalled before writing
  could send after a second authorization at t0 + delay (unit test: the second worker was told `send` 1 s later); a
  stalled worker still wrote late; sensitive query values (`token`, `api_key`, session ids) were stored in evidence.
  Fixes: a 1 s send window per authorization (`fetchResponseHead` refuses to write after it; the step re-authorizes;
  `begin_link_request` authorizes nothing before the previous window plus the crawl delay); a `lost` gate answer for
  duplicates; an unsent request is never recorded as an observation (found while testing: it had overwritten a
  duplicate's real observation); sensitive query values redacted in evidence and findings (`crawl/url-redact.ts`).
  Concurrency is tested on the real clock (the shared fake clock let one execution's sleep consume the other's window).
- **Steps 2–6, site rules** (13 rules, deterministic, versioned, `website` attribution): duplicate titles and
  descriptions, exact and near-duplicate content (advisory), confirmed broken links, links redirecting to broken
  pages, redirected links, links to robots-blocked pages, canonical targets with confirmed availability problems,
  invalid / unavailable / non-reciprocal hreflang, potential orphan pages (advisory, only with complete crawl
  coverage). Each finding has a stable fingerprint, version, severity, explanation, evidence, remediation and its
  affected pages (`analysis_finding_pages`).
- **Step 7, aggregation**: one bounded snapshot (`site_rule_input`), pure evaluation, one transactional idempotent save
  (`save_site_findings`), per-rule coverage with skip reasons, and summary aggregates (findings by rule, duplicate
  groups, broken-link source pages, redirected targets, crawl limitations, Firecrawl and direct HTTP usage apart).
- **Decision to review**: a complete crawl yields no broken-link findings by construction (every linked page is
  fetched and a 404 page is a page-level `availability.not_found` finding); broken-link findings come only from
  twice-confirmed link checks of targets the crawl did not fetch, as the brief requires. The M4.5a follow-up (`caaa7f6`, "M4.5a: Refine failure attribution and evidence persistence") is committed
and was re-verified in this session (its pgTAP and unit tests pass in the runs below). M4.5a (`6af11bb`) was
accepted after a targeted AI-assisted review, subject to those corrections. M4.4 (`0e887f0`, `e712dbe`, `b09d0c0`)
is accepted for continued local development, not production release.

## M4.5b follow-up (review of `4ef9134`; architecture §15.6, "Follow-up")

Each suspected defect was reproduced on `4ef9134` before any change (unit tests in
`tests/crawl-link-replay.test.ts` and `tests/crawl-link-check.test.ts`; a temporary pgTAP probe for the database).

| # | Review item | Reproduced on `4ef9134` | Fix | Tests |
|---|---|---|---|---|
| 1a | 429 recorded, crash before the stop is returned | **Confirmed**: the replayed step sent HEAD /b and /c | Persisted stop: no claim and `begin_link_request` = `stopped` once a 429 is recorded; the coordinator reads `stop` from the database | unit, pgTAP, integration `replay-429` |
| 1b | Crash after accounting, before sending | Safeguard held (2 counted, 1 observation) | none (uncertain request stays counted) | unit |
| 1c | Crash after sending, before recording | Observation once, but **crawl delay skipped** (see 2) | see 2 | unit |
| 1d | Crash after recording, before returning | Safeguard held; local `started`/`stop` counters were still the decision source | Step result = database status; counters removed | unit, integration `crash-after-record` |
| 1e | Crash after a first 404 | Safeguard held (confirmed once, 30 s apart) | none | unit |
| 1f | Concurrent execution of one lease key | Observations stayed consistent; **crawl delay violated (0 ms)** | Gate (2) plus claimed-observation count on `record_link_check` | unit, pgTAP |
| 2 | Crawl delay across retries | **Confirmed**: retry sent 0 ms after the previous request (`sentAny` reset) | `link_last_request_at` persisted; `begin_link_request` returns `wait` until the delay has passed since the run's last request (grant or end of observation) | unit, pgTAP, integration (all gaps ≥ 1 s) |
| 3 | Evidence validation | **Confirmed**: `reachable` with 404, status 999, method `post`, budget refusal as `reachable`, unknown refusal were all **accepted** | `app_private.link_observation_outcome` derives the outcome from the evidence and rejects malformed/contradictory records; error codes and request accounting checked; confirmation also checks `observed_at` ≥ 30 s and the same destination | 43 adversarial pgTAP |
| 4 | Redirect evidence | **Confirmed**: requests had no URL; a redirect whose destination changed between observations was **confirmed broken** | Sanitized per-request URLs; `DESTINATION_CHANGED` → `inconclusive`; `broken_via_redirect` and `broken_links_via_redirect` | unit, pgTAP, integration `redirects` |
| 5 | Integration | — | `supabase/functions/_integration/` harness: real worker, store and Inngest durable execution on the local database, scripted status answers; 6 scenarios | all pass |

Assumption to review: the crawl-delay guarantee is between request grants (`begin_link_request`) and from the end
of each observation; within one observation the worker pauses after each response.

## M4.5b as built (details: architecture §15.6)

- **What it does**: after fetching, the internal link targets the crawl did not assess (at most 200, most-linked
  first, fewer when steps or time are short) are checked with our own pinned fetcher, status line and headers only.
  HEAD first; GET to the same URL when HEAD answers 400/401/403/404/405/410/501; redirects followed by us, at most
  3 hops, each re-checked for scope, robots and DNS; the crawl delay between every request. Every request is
  counted before it is sent (`begin_link_request`, run budget 600).
- **Confirmation**: a 404/410 waits (durable sleep, not a blocked function) and is observed again at least 30 s
  later; only a second 404/410 makes `confirmed_broken`. The database refuses any other path to that outcome.
  401/403, 429, 5xx and timeouts are never broken. A 429 stops link verification (rest `unchecked`).
- **Outcomes**: reachable, redirected, confirmed_broken, access_restricted, rate_limited, temporarily_unreachable,
  robots_blocked, out_of_scope, budget_skipped, unchecked, plus **inconclusive** (redirect loops, too many hops,
  invalid responses, unexpected statuses) — added because those targets were checked and `unchecked` would misstate
  them.
- **Not included** (M4.5c): site-wide broken-link findings. The summary carries counts only (`broken_links`,
  `link_targets_eligible`, `link_targets_planned`, `link_check_requests`, `link_checks_by_outcome`).
- **Changes to the drafted tests** (written in the previous session, never run before this one): the "404 then
  200" case configured answers that repeat 404 for the second HEAD and GET (the fake counts per method), so it could
  not express the scenario; the answers were corrected. The cancellation case expected an awaiting check to keep a
  null outcome; run end now closes open checks as `unchecked` (`RUN_ENDED`) so nothing stays open, and the test
  asserts that.

Review history: `e712dbe`, `b09d0c0` and `6af11bb` were reviewed by an AI assistant (ChatGPT) at the owner's
request. That is AI-assisted review, not independent human sign-off; no human sign-off is recorded yet.

## M4.5a follow-up (review of `6af11bb`; architecture §15.5, "Follow-up")

| # | Review item | Inspected and found | Change | Tests |
|---|---|---|---|---|
| 1 | HTTP error classification | One `availability.http_error` rule, critical for every status ≥ 400, recommending HTTP 200 even for removed or restricted pages; the rendering-service status was never compared with our own request | Five rules: `not_found` (404/410, high), `access_restricted` (401/403, medium), `rate_limited` (429, low), `server_error` (5xx, high), `http_error` v2 (other 4xx, medium). Removed/restricted pages are never told to return 200. Website attribution only when our own request also got an error; own 2xx/3xx → `provider`; not checked → `unknown` | 3 unit tests (9 statuses, wording, remediation, provider-only, unconfirmed, no HTML) |
| 2 | Failed-page attribution | Failed pages had no attribution; a provider failure produced a high website finding; summary severity counted every finding | `failure_attribution` on failed pages and `attribution` on every finding (`website`, `provider`, `crawler_policy`, `unknown`). Non-website findings are reported as `low`. Summary severity, category, totals and pages-with-findings count website findings only; `limitations_total`, `findings_by_attribution`, `pages_failed_by_attribution` count the rest | 2 unit, 1 worker, pgTAP (summary, invalid values) |
| 2b | Count consistency | **Confirmed gap**: a lease still open when fetching ended (or expiring after its last attempt) became `failed` without a page row, so `pages_total` exceeded page rows and `pages_done` | Such URLs are now `skipped` with `not_completed` / `lease_expired` (still `partial`). `failed` always means a failed page row exists. Invariant: page rows = `pages_done` = `pages_total` = summary fetched + failed | pgTAP (reproduced first: total 4 vs rows 3), worker invariant test |
| 3 | FAQ answer truncation | **Not lost.** `content_stats.answer_words_capped` (stored whole) lists positions equal to `analysis_page_questions.position` (both use insert order); no schema change needed | none | pgTAP database round trip |
| 4 | Sitemap membership | **Confirmed gap**: membership came from the first-discovery source, so a seed (or link-first URL) listed in a sitemap was never known as listed | `analysis_crawl_urls.in_sitemap` set by `record_sitemap_membership` for every in-scope sitemap URL, including duplicates of known URLs; source unchanged; `claim_crawl_urls` returns it; `noindex_in_sitemap` uses it | 3 worker tests, pgTAP (seed, link-first, duplicates, bounds) |

## M4.5a as built (details: architecture §15.5)

- **Rule engine** `crawl/rules/` (engine, types, signals, availability, metadata, headings, canonical, content):
  20 page rules, each with id, version, category, severity, title, page-specific description, evidence,
  recommendation. Findings are produced in the page step and saved by `save_crawled_page` in the same
  transaction; the fingerprint is `sha256(rule_id | page url | subject)` (database trigger).
- **Evidence gates**: HTML rules only for fetched 2xx pages; a family that is `unavailable`/`not_checked` never
  yields "missing"; truncated outlines/heads only yield findings their kept items prove; capped titles and
  descriptions are lower bounds (long, never short or missing); thin content only from HTML word counts.
  Length and thin-content rules carry `heuristic: true`, a threshold, and "advisory" wording.
- **Failed pages**: a URL that fails for good (provider page failure after 3 attempts, DNS/unsafe address,
  redirect off site) is stored as a page row with `fetch_status = 'failed'` and its availability findings, in the
  same `complete_crawl_url` call that ends it. Since the follow-up, leases that end without a result are skipped
  (`not_completed`, `lease_expired`); `RUN_ENDED` (failed or cancelled runs) stores no page.
- **Redirect loops**: `fetchVerified` now reports `REDIRECT_LOOP` when a redirect revisits a URL (before the
  redirect cap); site verification maps it like `TOO_MANY_REDIRECTS`.
- **Inlinks**: `inlinks_internal` is nullable with no default (existing zeros, never calculated, set to null);
  calculated when the run is aggregated: distinct fetched pages of the run linking to the page, self-links
  excluded. Crawl-scoped, not website-wide.
- **Safeguards from the approval**: extractor version bumped to `html-v3` with `fingerprintsComparable()` (both
  versions equal and both hashes present); provider markdown no longer marks the `content` family collected
  (`content_stats.word_count_source`: `html`, `provider_markdown`, `none`); parser CPU/memory in the Deno Edge
  runtime, with rendered and source HTML processed together, stays a mandatory M4.9 gate; the `tree-adapter.ts`
  relocation is now covered by a full E2E and integration run (below).

## Completed milestones

| Milestone | Content | Commit(s) |
|---|---|---|
| M1 | Workspace, onboarding, project navigation, website verification | before `58c15ff` |
| M2 | Background homepage analysis, Firecrawl, Inngest, usage tracking and recovery | before `58c15ff` |
| M3 | Website Audit dashboard, findings, pages, history, project access controls | `58c15ff` (review fixes) |
| — | Signed-in E2E on the isolated local stack | `f93ecba`, `eb3e0cf`, `8a116f8` |
| M4.0 | Firecrawl capability spike (3 requests, 3 credits) | `9cc1bde` |
| M4.1 | Site-crawl database foundation (RLS, frontier, budget reservations) | `f957b39` |
| M4.2 | URL normalization, scope, robots.txt, sitemaps, SSRF | `101e693` |
| M4.3 | Site crawl coordinator (leases, retries, delays, cancellation, usage, finalization) | `51c4920`, `38c8783` |
| M4.4 | HTML extraction, link graph, structured data, questions, entities, fingerprints | `0e887f0`, `e712dbe`, `b09d0c0` |
| M4.5a | Page audit rules, failed pages, crawl-scoped internal inlinks | `6af11bb`, `caaa7f6` |
| M4.5b | Secure internal link verification (conditionally approved) | `4ef9134`, `e3d9cdb` |
| M4.5c | Site-wide audit rules and aggregation (accepted at report level) | `7f08f56`, `f36845f` |
| M4.6 | Server-side audit queries, comparison contract, rule manifest (awaiting review) | "M4.6: Server-side audit queries and indexing" |
| M4.7 | Website Audit dashboard (accepted) | `da92ddc` … `8c9397b` |
| M4.8 | Historical comparison: Part A, data layer, screen, explorer, detail (awaiting review) | `272a1ba`, `0b51a16`, `0fd3692`, `e2e8b9e`, `9e0411a` |
| M4.9 | Local full-site workflow and real-world validation | `b2163ca` |
| M5 | SEO Intelligence (Search Console), accepted live for local development | `49e7912` … `9456482`, `f984a55` |
| M5 AI | AI Intelligence, partly validated live | `ae59857` |
| — | Design system and frontend overhaul | `fc2ff5d` |
| M5 seo-v3 | SEO for websites without search traffic | `5563942` |
| M6 | WordPress integration and action engine | `42c2663` |
| M7 | Search Console monitoring | `01bd6ad` |
| M8 | Google algorithm updates, and its corrections | `7cc2caa`, `e6bc129` |
| M9 | Competitor Intelligence | `6d18121`, `9db7e73`, `91719fb` |

M4.9 to M9 are complete for local development only.

Agents push only with explicit approval. `git log -4` shows the latest hashes.

## Uncommitted changes

None recorded after `91719fb` (verify with `git status`).

## Architecture decisions (details: `docs/architecture/m4-full-site-crawl.md` §14, §15.4; `docs/adr/`)

- Firecrawl `rawHtml` (rendered) plus our own pinned fetcher (source HTML, headers, redirects, robots, sitemaps).
- parse5 for HTML (with a budgeted tree adapter); robots-parser 3.1.2; fast-xml-parser 5.12.1 (entities off).
- No raw HTML, full markdown or FAQ answer text is stored; only bounded derived fields, hashes and counts.
- Rendered and source head signals are stored separately (`head_source`, `head_source_differs`).
- Every signal family records `collected`, `truncated`, `unavailable` or `not_checked` (`signal_status`).
- Main content: first eligible visible `<main>` with words, else `<body>`, minus scripts, frames, hidden elements,
  navigation and page chrome. Static visibility policy: `hidden` (not `until-found`); CSS is not evaluated.
- Fingerprints only from complete observations (no character cap hit, no depth cut); extractor version `html-v3`
  (M4.5a); fingerprints of different versions are never compared.
- Page findings come only from versioned deterministic rules over stored evidence; "not collected" is never
  "missing". Failed fetches are page rows with availability findings. Inlinks are crawl-scoped.
- Parser budget 200,000 created nodes; over it, a document is refused as `too_complex` and its signals unavailable.
- Entities are declarations, never verified facts. AEO/GEO observations are not measured AI visibility.
- M4.5–M4.8 use zero Firecrawl credits; the purpose-built validation-site crawl happens in M4.9.
- Default 10 pages per site run; hard ceiling 300; site runs can be started only on a local stack with both switches set
  (`docs/testing/live-site-workflow.md`).

## Follow-up review of `e712dbe` (findings, reproduction, fix, tests)

Every finding was reproduced on `e712dbe` before any change (scratch script against the existing APIs), and each
has regression tests in `tests/crawl-html-hardening.test.ts` (21 tests) written before the fix.

| # | Finding | Reproduced on `e712dbe` | Fix | Tests |
|---|---|---|---|---|
| 1 | Hidden content and region consistency | **Confirmed.** Hidden text counted (7 words for 4) and in statistics; `<main>` under a hidden ancestor used; multiple mains (hidden, empty, visible) fell back to a body that included the hidden main | Static visibility policy (`isHidden`) in the content filter (text, hash, SimHash and statistics share it); eligible-main rule (not hidden, no hidden or chrome ancestor); first eligible main with words | 5: hidden descendants, `until-found`, hidden ancestor / main inside aside, multiple and role mains, `aria-hidden` kept |
| 2 | Accordion answer association | **Confirmed.** Deduplicated `<h3><button aria-controls>` lost its answer (null instead of 5); the next question absorbed its neighbour's answer (7 instead of 2) | The heading keeps its button as control; an existing `aria-controls` target is the answer (explicit beats position); sibling heuristic only without one | 2: target beyond the next heading, nested container, missing target fallback, counted once |
| 3 | Content truncation provenance | **Confirmed.** Two different pages sharing a 1 MB prefix got the **same** content hash with no truncation recorded; depth-cut pages had hashes; capped answer lengths had no provenance | `collectText` reports truncation; `truncation.content`, signal `truncated`, null `content_hash`/`simhash` for capped text and for depth-cut documents; `content_stats.answer_words_capped` lists lower-bound positions | 4 |
| 4 | Charset prescan | **Confirmed.** Meta in comments, `charset=` in unrelated attributes, invalid-then-valid labels, pragma without `http-equiv`, `x-user-defined` all mishandled (header precedence and attribute order were already correct) | New `crawl/charset.ts`: WHATWG prescan of 1,024 bytes (comments and other tags skipped, `need pragma` rules, unknown labels skipped, UTF-16 → UTF-8, `x-user-defined` → windows-1252); BOM > HTTP > meta > UTF-8 | 6: comments, attributes, invalid then valid, pragma order, BOMs (UTF-8, UTF-16LE/BE) and HTTP precedence, UTF-16/x-user-defined/1,024-byte bound |
| 5 | Parser resource limits | **Confirmed, most severe.** The post-parse depth limit did not bound parsing: 7 KB of crafted HTML used 364 MB, 29 KB used 1.8 GB / 10 s, 57 KB crashed the process (heap exhausted). Linear 2 MB inputs took up to 3.9 s and 809 MB | Node budget in the parse5 tree adapter (`html/tree-adapter.ts`): 200,000 created nodes, then the parse is abandoned and the page reported `too_complex`. Source locations dropped (merged `<html>`/`<body>` attributes tracked by the adapter instead), lowering memory | 4: 30 KB amplification refused, refusal reported as unavailable, 120k-node page still parsed, stray-attribute rule kept |

Benchmark after the fix (Node 26, laptop, fresh process per case; RSS includes ~55 MB Node baseline):

| Crafted input | Before | After |
|---|---|---|
| Formatting reconstruction 500² (7 KB) / 2k² (29 KB) / 4k² (57 KB) | 364 MB / 1.8 GB, 10 s / crash | refused: 140 / 141 / 144 MB, ≤ 0.3 s |
| 2 MB nested `<div>` / unclosed `<b>` / adoption-agency / nested tables | 0.68–0.81 GB, 1.5–3.9 s parse | refused: 131–226 MB, 0.25–0.8 s |
| 2 MB ordinary text / 1.4 MB attributes / 2 MB comment | ≤ 233 MB | parsed: 182 / 101 / 58 MB, ≤ 0.5 s |
| Ordinary 200,000-node page (budget size) | — | parsed: 182 MB, 0.6 s (420,000 nodes would reach 256 MB) |

Supabase Edge Function limits (docs, read 2026-12-01): 256 MB memory, 2 s CPU per worker, 150 s (free) / 400 s
(paid) wall clock.

Two earlier tests (`0e887f0`) asserted partial observation of 260,000/420,000-node pages at a 200,000 visit cap.
That cap became unreachable under the parse budget and was removed; the tests now assert the refusal.

## Existing issues addressed

- **E2E preflight** now checks membership and data on the isolated **local** stack (`scripts/e2e-local-stack.mjs`,
  no `--linked`/`--remote`) and fails with a "start the local stack" hint when it is down. Verified: all checks
  pass (viewer, 6 succeeded runs). `npm run test:e2e:user -- --grant-viewer`, which wrote to the hosted project,
  is now refused before any network call. Tests: `tests/e2e-local-stack.test.ts` (3).
- **Historical secret findings** (reviewed without printing values; names, types and fingerprints only):
  - `73d565a` (and `0f060f5`): nine `supabase/.temp/*` CLI state files. Version strings, a storage migration
    name, project ref, `linked-project.json` (ref, name, organization id and slug) and `pooler-url` (no password
    component, no JWT, no key). **Identifiers, not credentials; no rotation needed.** Untracked since `07e9e5e`.
  - `944cd29` `.env.local`: Supabase URL, Supabase publishable key, Clerk publishable key: browser-public by
    design, **no rotation needed**.
  - `944cd29` `.env.e2e.local`: a **Clerk test-instance secret key** (genuine exposure; commit is on
    `origin/main` of a public repository), plus the E2E test e-mail and project id. Owner reports it revoked; the
    key in use now has a different scanner fingerprint (`a5a7c106b2` vs exposed `8b859b72c4`), consistent with
    rotation. Revocation itself cannot be verified without using the old key, which is not done.
  - The historical scanner stays enabled and still reports these; history is not rewritten.

## Test results (2026-12-04, M4.7b)

| Check | Result |
|---|---|
| Unit (`npm test`) | 494 / 494 pass (7 new in `audit-overview.test.tsx`; overview copy updated in `audit-ui` / `audit-integration`) |
| Typecheck, build | pass |
| Database (`supabase test db`, no schema change) | 766 / 766 pass |
| HTTP security probes | 8 / 8 pass |
| Secret scan, tracked files | pass |
| Layout (3 viewports × light / dark, new site-run Overview screen) | 6 / 6 pass, no horizontal overflow |
| E2E (local stack, 3 workers) | 98 / 98 pass (new: at most 4 audit reads for the Overview after the runs summary; tile links by keyboard) |

## Test results (2026-12-04, M4.7a)

| Check | Result |
|---|---|
| Unit (`npm test`) | 487 / 487 pass (10 new: `audit-dashboard-model.test.ts`, catalog vs manifest in `rule-manifest.test.ts`) |
| Typecheck (`npm run lint`), build | pass |
| Database: reset (32 migrations from empty, 46.6 s), `supabase test db` | 766 / 766 pass (28 new in `audit_dashboard_test.sql`) |
| HTTP security probes (`npm run test:security`) | 8 / 8 pass (extended) |
| Deno check, five Edge Functions | pass |
| Secret scan, tracked files | pass |
| E2E (local stack, 3 workers) | 95 / 95 pass |
| Benchmarks | see "M4.7a as built"; isolation check `not_found` |

## Test results (2026-12-04, M4.6.1 final safeguards)

| Check | Result |
|---|---|
| Unit (`npm test`) | 477 / 477 pass |
| Typecheck (`npm run lint`), build | pass |
| Database: reset (31 migrations from empty), `supabase test db` | 738 / 738 pass (700 + 38: 25 masking and fixture assertions in `audit_privileges_test.sql`, 13 in `audit_compare_test.sql`; 3 earlier expectations corrected, see defect 4) |
| Upgrade of a populated M4.6.1 database (benchmark seed) | pass: 34.1 s; `supabase test db` 738 / 738 on the upgraded database; no unmasked query value in any findings display column |
| HTTP security probes (`npm run test:security`) | 8 / 8 pass |
| Deno check, five Edge Functions | pass (exit 0 each) |
| Secret scan, tracked files | pass. History scan: only the known `944cd29` / `73d565a` / `0f060f5` entries (see "Existing issues addressed") |
| E2E (local stack, 3 workers) | 95 / 95 pass |
| Controlled integration (`_integration/link-replay.ts`, real worker, store, Inngest) | 8 / 8 scenarios pass |
| Recorded integration, 3 pages, real Edge Function, fake Firecrawl | identical to the earlier recording on every compared field; display columns populated (3 pages, 5 findings); **0 Firecrawl credits** |
| Benchmarks | reads unchanged (geometric mean p50 ratio 0.98 over 57 cases); comparison 300 × 300 2,059 → 2,158 ms p50, p95 2,468 → 2,287 ms (same machine, same day) |

## Test results (2026-12-04, M4.6.1)

| Check | Result |
|---|---|
| Unit (`npm test`) | 477 / 477 pass (476 + 1: rule titles and recommendations contain no URLs) |
| Typecheck (`npm run lint`), build | pass |
| Database: reset (30 migrations from empty), `supabase test db` | 700 / 700 pass (628 + 72: 37 in the new `audit_privileges_test.sql`, 32 in `audit_compare_test.sql`, 3 in updated files) |
| Upgrade of a populated M4.6 database | pass: 21.5 s, every row backfilled, benchmarks run on the upgraded database (architecture §15.9) |
| HTTP security probes (`npm run test:security`, local PostgREST) | 8 / 8 pass: originals refused directly, embedded, as filters and sort keys (42501); display columns masked; RPCs masked and search cannot probe a hidden value; forged cursor refused; cross-tenant empty / `not_found`; anon refused; tampered payload, wrong key, expired and `alg: none` tokens 401; internal schemas 406, helpers 404, worker functions refused; role switching via `set_config` 404, via headers refused; writes refused |
| Deno check, five Edge Functions + integration harness | pass (exit 0 each) |
| Secret scan, tracked files | pass (re-run after staging) |
| E2E (local stack, 3 workers) | 95 / 95 pass |
| Controlled integration (real worker, store, Inngest) | 8 / 8 scenarios pass, same site findings as M4.6; worker writes populate every display column (16 pages, 56 findings); comparison on the harness runs: 3 persistent, 1 `not_reassessed: link_coverage_incomplete` (was resolved by `links_removed` in M4.6; both runs partial) |
| Recorded integration, 3 pages, real Edge Function, fake Firecrawl | pass: run state, frontier, the 5 page findings, usage rows and provider requests identical to the earlier recording; **0 Firecrawl credits** |
| Benchmarks | architecture §15.9: reads unchanged within noise; comparison 300 × 300 1.51 s p50 (M4.6 on the same machine and day: 1.68 s) |

## Test results (2026-12-03, M4.6)

| Check | Result |
|---|---|
| Unit (`npm test`) | 476 / 476 pass (472 + 4 net: rule manifest tests; the audit API, model, UI and integration tests were rewritten for the server-side contracts) |
| Typecheck, build | pass |
| Database: reset (27 migrations from empty), `supabase test db` | 628 / 628 pass (497 + 131: 80 in `audit_queries_test.sql`, 51 in `audit_compare_test.sql`) |
| Deno check, five Edge Functions + integration harness | pass (exit 0 each) |
| Secret scan, tracked files | pass (re-run after staging) |
| E2E (local stack, 3 workers) | 95 / 95 pass (92 + the bounded-reads test in three viewports; the read-only guard now allows POSTs to the named audit read functions only) |
| Controlled integration (real worker, store, Inngest) | 8 / 8 scenarios pass, same findings as M4.5c; every site run (succeeded, partial, cancelled) recorded a 38-rule manifest; overview and comparison RPCs run on these runs (3 persistent, 1 resolved by `links_removed`, partial limitations reported) |
| Recorded integration, 3 pages, real Edge Function | pass: 5 page findings, 0 site findings, manifest recorded, orphan `not_evaluated: insufficient_crawl_coverage`, 3 fake usage rows, reservation released, **0 Firecrawl credits** |
| Benchmarks | architecture §15.8 (all list, detail, facet and history queries ≤ 50 ms p50 at 300 pages; comparison 1.4–1.5 s p50 at maximum size; concurrent dashboard p95 342 ms) |

## Test results (2026-12-03, M4.5c follow-up)

| Check | Result |
|---|---|
| Unit (`npm test`) | 472 / 472 pass (466 + 6; the 6 new site-rule tests failed before the change), including the send-window concurrency and delayed-dispatch tests |
| Typecheck, build | pass |
| Database: reset (22 migrations from empty), `supabase test db` | 497 / 497 pass (8 new in `site_rules_test.sql`) |
| Deno check, five Edge Functions + harness | pass |
| Secret scan, tracked files | pass (re-run after staging) |
| E2E (local stack, 3 workers) | 92 / 92 pass |
| Controlled integration | 8 / 8 scenarios pass; `site-rules` now also shows `links.internal.to_unavailable_page` 1 finding / 1 referring page (`/services` → crawled 404 `/retired`); the orphan candidate is still evaluated (complete extraction, sitemap and frontier) |
| Recorded integration, 3 pages, real Edge Function | pass (discovery with the new truncation argument): 5 page findings, 0 site findings, orphan `not_evaluated: insufficient_crawl_coverage`; **0 Firecrawl credits** |

## Test results (2026-12-03, M4.5c)

| Check | Result |
|---|---|
| Unit (`npm test`) | 466 / 466 pass (443 + 23: 13 site rules, 5 aggregation, 3 send-window/replay, 1 redaction, 1 outbound send window; the Step 1 tests failed before the fix, the site-rule tests before the engine existed) |
| Typecheck, build | pass |
| Database: reset (21 migrations from empty), `supabase test db` | 489 / 489 pass (38 in `site_rules_test.sql`, 1 new in `link_checks_test.sql`) |
| Deno check, five Edge Functions + integration harness | pass (exit 0 each) |
| Secret scan, tracked files | pass (re-run after staging) |
| E2E (local stack, 3 workers) | 92 / 92 pass |
| Controlled integration (real worker, store, Inngest Dev Server) | 8 / 8 scenarios pass, including `site-rules` (complete crawl: `metadata.title.duplicate` 1 finding / 2 pages, `content.duplicate` 1/2, `content.near_duplicate` 1/3, `canonical.points_to_non_200` 1/1, `international.hreflang_missing_return_link` 1/2, `links.orphan_in_sitemap` 1/1, `indexability.blocked_by_robots_but_linked` 1/1, no broken-link finding; summary: 3 duplicate groups, not partial, 0 own HTTP requests) and `site-links` (capped crawl: `links.internal.broken` 1/2, `links.internal.redirects_to_broken` 1/1, `links.internal.redirected` 1/1; 12 own HTTP requests; orphan rule not evaluated) |
| Recorded integration, 3 pages, real Edge Function, fake Firecrawl | pass: same page findings as before, `/contact` one real HEAD → `reachable`, no site findings (none apply), orphan rule `not_evaluated: insufficient_crawl_coverage`; 3 fake usage rows, reservation released, **0 Firecrawl credits** |

## Test results (2026-12-03, M4.5b follow-up)

| Check | Result |
|---|---|
| Unit (`npm test`) | 443 / 443 pass (433 + 10: 8 in `crawl-link-replay`, 2 in `crawl-link-check`; 7 of them failed on `4ef9134`) |
| Typecheck, build | pass |
| Database: reset (20 migrations from empty), `supabase test db` | 450 / 450 pass (389 + 61: 43 in the new `link_evidence_test.sql`, the rest new cases in `link_checks_test.sql`, rewritten for the new signatures) |
| Deno check, five Edge Functions (+ the integration harness) | pass (exit 0 each) |
| Secret scan, tracked files | pass (re-run after staging) |
| E2E (local stack, 3 workers) | 92 / 92 pass (a first attempt did not start: its web server collided with a concurrent `npm run build`; rerun alone passed) |
| Controlled link integration (real worker, store, Inngest Dev Server; scripted status answers) | 6 / 6 scenarios pass: 404→404 confirmed (4 requests, observations ≥ 30 s apart); 404→200 reachable; cancellation during confirmation (`RUN_CANCELLED`, `unchecked: RUN_ENDED`, 2 requests); 429 + injected crash + replay (1 request, rest `unchecked: RATE_LIMITED`); crash after recording (each target once); redirects (fallback→redirect `redirected`, loop `inconclusive`, off-site `out_of_scope`, changed destination `inconclusive: DESTINATION_CHANGED`, redirect to 404 confirmed with `broken_via_redirect`). Every request gap ≥ 1 s |
| Recorded integration, 3 pages, real Edge Function, fake Firecrawl | pass: same as before (`/contact` one real HEAD → `reachable`, its evidence accepted by the new validation), 5 findings, 3 fake usage rows, reservation released, **0 Firecrawl credits** |

## Test results (2026-12-03, M4.5b)

| Check | Result |
|---|---|
| Unit (`npm test`) | 433 / 433 pass (407 + 26: `outbound-head` 4, `crawl-link-check` 11, `crawl-link-worker` 11; all failed before the implementation, modules missing) |
| Typecheck, build | pass |
| Database: reset (19 migrations from empty), `supabase test db` | 389 / 389 pass (331 + 58 in `link_checks_test.sql`, incl. the M4.5a follow-up tests) |
| Deno check, five Edge Functions | pass (exit 0 each) |
| Secret scan, tracked files | pass (re-run after staging the new files) |
| E2E (local stack, 3 workers) | 92 / 92 pass |
| Local integration, 3 pages, fake Firecrawl | pass: run succeeded (partial, `/contact` skipped for budget); `pages_done` = `pages_total` = page rows = 3; same 5 findings as before; `/contact` became the one eligible link target and was checked with **one real HEAD to the validation site** → `reachable` (200); summary `link_check_requests` 1, `broken_links` 0; 3 Firecrawl usage rows (fake), reservation released; **0 Firecrawl credits**. A confirmed-broken path was not exercised against a live site (the validation site has no broken internal link); it is covered by unit and pgTAP tests |

## Test results (2026-12-02, M4.5a follow-up)

| Check | Result |
|---|---|
| Unit (`npm test`) | 407 / 407 pass (402 + 5; 10 new or changed tests failed before the fix) |
| Typecheck, build | pass |
| Database: reset (17 migrations from empty), `supabase test db` | 331 / 331 pass (`page_attribution_test.sql` failed before the migration; it then exposed the count gap, fixed) |
| Deno check, five Edge Functions | pass (exit 0 each) |
| Secret scan, tracked files | pass |
| E2E (local stack, 3 workers) | 92 / 92 pass |
| Local integration, 3 pages, fake Firecrawl | pass: `pages_done` = `pages_total` = page rows = 3; 5 findings, all `website`; `limitations_total` 0; inlinks 2/2/2; validation site has no sitemap (membership false); 3 usage rows; reservation released; **0 Firecrawl credits** |

## Test results (2026-12-01, M4.5a)

| Check | Result |
|---|---|
| Unit (`npm test`) | 402 / 402 pass (378 + 21 page-rule tests + 2 worker + 1 outbound loop; 2 outbound/scope cap tests now use distinct URLs, loops expect `REDIRECT_LOOP`) |
| Typecheck (`npm run lint`), build | pass |
| Database: `supabase db reset --local` (16 migrations from empty), `supabase test db` | 304 / 304 pass (258 + 46 in `page_rules_test.sql`) |
| Deno check, all five Edge Functions | pass (exit 0 each) |
| Secret scan, tracked files | pass |
| Secret scan, history | fails on old commits (pre-existing, documented below, not suppressed) |
| E2E (`npm run test:e2e`, local stack, 3 workers) | 92 / 92 pass (first full run including the `tree-adapter.ts` relocation) |
| Local integration, 3 pages, recorded responses, fake Firecrawl | pass: run succeeded (partial: `/contact` skipped for budget), extractor `html-v3`, 5 findings persisted (`canonical.missing` ×3, `content.thin` on `/work` 35 words and `/services` 65 words), every fingerprint = sha256(rule\|url\|), inlinks 2/2/2 cross-checked against the link graph (self-links excluded), summary `{"2xx":3}`, 3 usage rows, reservation released, 3 fake provider requests, **0 Firecrawl credits** |

The unit regression tests (`tests/crawl-page-rules.test.ts`, worker and outbound tests) were run and failed before
the implementation. `page_rules_test.sql` was written before the migration but first executed after it.

## Test results (2026-12-01, M4.4 hardening commit)

| Check | Result |
|---|---|
| Unit (`npm test`) | 378 / 378 pass (354 + 21 hardening + 3 local-stack tooling) |
| Typecheck (`npm run lint`), build | pass |
| Database: `supabase db reset --local` (15 migrations from empty), `supabase test db` | 258 / 258 pass |
| Deno check, all five Edge Functions | pass (Inngest re-checked after the `tree-adapter.ts` split) |
| Secret scan, tracked files | pass |
| Secret scan, history | **fails on old commits** (above): pre-existing, documented, not suppressed |
| E2E (`npm run test:e2e`, local stack, 3 workers) | 92 / 92 pass |
| E2E preflight (local stack) | all checks pass |
| Local integration, 3 pages, recorded Firecrawl responses | pass: 3 pages, `/contact` skipped (budget), 13 links, fingerprints byte-identical to earlier runs, source HTML decoded (`parsed`), `answer_words_capped = []`, 3 usage rows, reservation released, provider gaps 3.6 s and 3.3 s (delay 1 s), 13 steps, largest output 211 bytes |

The `tree-adapter.ts` split (a move with no behaviour change) came after the E2E and integration runs; it was
re-verified with the unit suite, typecheck, build and the Inngest Deno check.

## Known limitations

- **Audit queries (M4.6)**:
  - Since M4.6.1 members read masked display columns only (ADR 0005). Path masking is heuristic (a secret in an
    ordinary-looking path segment is not detected); page titles, descriptions and headings are page content and are
    shown as published; evidence nested deeper than 8 levels is omitted. Search matches masked URLs only, so a
    search for a hidden value finds nothing. URL hashes readable by members can be matched against guessed URLs.
  - Masking costs about 0.29 ms per finding row at write time (PL/pgSQL).
  - Comparisons need complete run coverage to accept link removal, so comparisons between partial runs (page limit
    reached) report removed links as `link_coverage_incomplete`.
  - A comparison is computed on demand for every page request: about 0.8 s p50 / 0.9–1.1 s p95 at the maximum size
    (two 300-page runs, 18,300 rows) since M4.8a; 10 simultaneous comparisons reach p95 2.1 s on this laptop. No
    stored comparison is needed at this size.
- **Comparison screen (M4.8)**:
  - "Compare with previous" in History is offered only for runs whose previous same-scope run is on a loaded
    history page; the run header has no compare entry (comparisons start from History or a shared URL).
  - The explorer's cursor page is not in the URL: refresh and back restore filters and sort, and the list starts
    at page 1.
  - Trends are deferred: no chart connects observations of different runs.
  - Comparisons classify conservatively: a cosmetically different canonical or hreflang declaration with the old
    target unassessed is `declaration_unverifiable`; group findings whose membership changed are `group_changed`;
    site runs recorded before M4.6 (local only) are `rule_version_unknown`; homepage and site runs are not compared.
  - Pages of a live (active) run can change between requests: totals and page counts are then not stable (the UI
    shows "Page n" and a notice), and a cursor whose row disappeared is refused (the UI returns to page 1). The
    Website Audit shows only succeeded runs, so this applies to API use, not the current screens.
  - Lists recompute exact totals on every call (a run's rows are scanned, at most ~16,000 findings); at the
    current ceiling this costs ≤ 50 ms, and no index was justified.
  - `analysis_runs.findings_count` (history column) still counts all findings; limitations are shown beside it.
  - UI tests answer audit queries through a fixture double (`tests/fixtures/audit-rpc.ts`); server semantics are
    covered by pgTAP and the real-data E2E spec, not by that double.
  - Benchmarks ran on one laptop (local Docker stack, 7.4 GB RAM) and are indicative, not production capacity.
- Visibility is static markup only: CSS (`display:none`, off-screen), scripts and computed styles are not
  evaluated; `aria-hidden` content is counted.
- Images: `srcset`, `<picture>` sources and lazy-loading attributes (`data-src`, `data-srcset`) are not read; an
  invalid `src` is recorded as `missing`.
- FAQ answers: `answer_words` reads at most 20,000 characters (`answer_words_capped` marks lower bounds); answers
  not in the DOM (collapsed, loaded on click) are recorded as not present, never guessed.
- Content: text beyond 1,000,000 characters is not read (truncated, no fingerprints); content below 256 nesting
  levels is cut (truncated, no fingerprints); documents over 200,000 parsed nodes are refused (`too_complex`).
- Encoding: no re-decoding after a `<meta>` beyond 1,024 bytes; no guessing for undeclared legacy encodings.
- Resources: worst refused inputs still peak near 170 MB above Node's baseline, and linear 2 MB inputs take up to
  0.8 s in Node. **Mandatory M4.9 release gate:** re-measure CPU and memory in the Deno Edge runtime (2 s CPU,
  256 MB) with rendered and source HTML of the same page processed together, not isolated documents.
- Inlinks are crawl-scoped: links from pages not crawled (limit, budget, robots) are not counted; links are matched
  to the URL a page was requested at, not its redirect target; nofollow links count. Null for homepage runs and
  for site runs that did not reach aggregation.
- Sitemap membership covers the sitemaps read within the discovery limits (10 files, 50,000 URLs); a URL listed
  only in an unread sitemap is not known as listed.
- Failed page rows have `word_count = 0` (column is not null); `fetch_status = 'failed'` and the `content` signal
  `unavailable` mark it as not measured. Failure attribution is conservative: `website` needs an HTTP 5xx from
  our own request; network errors on our side stay `unknown`.
- HTTP status findings are confirmed only when our own request ran; with a crawl delay above 15 s it does not, so
  every HTTP error is reported as `unknown` (low) for such sites.
- `analysis_runs.findings_count` (set at success, used by the M3 homepage view) still counts all findings; the
  site-run summary separates website findings from limitations.
- Site rules (M4.5c) compare only this run's pages: duplicates across runs, pages beyond the page limit and
  external targets are not considered. Near-duplicate clusters can chain (A~B~C with A and C further apart); the
  finding lists the pairs and is advisory. Duplicate metadata of noindex or canonicalized pages is not reported.
- Canonical and hreflang targets are judged only when this run crawled or link-checked them; an in-site target
  neither crawled nor checked is skipped (coverage `not_assessed`), and external targets are never judged.
- Orphan candidates need a complete crawl (no limit, budget, time, step, depth, provider or lease skips, nothing
  pending, no failed page); default 10-page runs of larger sites never evaluate the rule (coverage says why).
- Findings are capped at 1,000 per run (lowest-ranked dropped, counted as `finding_limit`) and affected pages at
  300 per finding (the page ceiling, so all pages of a run fit).
- Stored evidence redacts sensitive query values by parameter name (worker side); a secret in an unusually named
  parameter or in a URL path is not detected there. Stored page URLs, `to_url` and `analysis_url_checks.url` keep the
  published URL for the worker; since M4.6.1 browser roles cannot read them and see the masked display columns.
- The send window adds up to 1 s per link request; a worker that cannot write within 1 s three times fails the step
  (Inngest retries it). The crawl delay is enforced on dispatch (when our worker writes a request), not on network
  arrival at the website.
- `links.internal.to_unavailable_page` uses one observation of a crawled page (website-attributed by our own request);
  a temporary error at crawl time is reported (low, "may be temporary") until a later run shows it resolved.
- `pages_with_findings` counts pages that a finding is about (`page_id`), not every affected page of group findings.
- Link verification (M4.5b): only targets on the verified host and its `www.` twin; external links are not checked
  (§17). Robots rules come from policies stored during the run; a target on an origin without one is `unchecked`
  (`ROBOTS_NOT_LOADED`). A crawl delay above 15 s checks no links. One 429 ends link verification for the run.
  Targets beyond the plan (200, or fewer by remaining steps/time) are counted as eligible but not checked. Status
  is our own request's view; it can differ from what a browser or search engine sees (geo, bot handling).
- Link requests are not exactly-once: a crash after a request was granted (or a duplicate step) can send it again;
  every granted request is counted, so the request budget over-counts rather than under-counts. A concurrent
  duplicate of a step can send a duplicate request to the same target (spaced by the crawl delay); its
  observation is discarded.
- The crawl delay is enforced between request grants and from the end of each observation, on the database's
  wall clock; within one observation the worker also pauses after each response. Clock skew between database
  and worker does not affect it (only the database clock is used).
- Redirect evidence drops query strings of foreign destinations and fragments everywhere; in-site query strings are
  kept (they identify the page).
- The controlled integration injects the status fetcher; real HTTP behaviour of `fetchResponseHead` is covered by
  unit tests with a fake transport and by the recorded integration (one real HEAD).
- Links are followed from the first 500 distinct targets per page.
- The timing-ratio complexity tests compare two sizes on one machine; heavy background load could disturb them.

## Security requirements and open items

- Clerk secret key exposed in `944cd29`: owner reports revoked; current key differs (fingerprints above).
- Hosted Supabase project is development-only. Authenticated E2E uses only the isolated local stack; the tooling
  no longer reads or writes the hosted project for E2E.
- GitHub repository is public: whether it stays public is **undecided**. Secret scanning and push protection are on
  (checked 2026-12-25).
- History secret scan keeps reporting the findings above; the scanner stays enabled; history is not rewritten.
- Production Clerk, production auth isolation and deployment: deferred to launch preparation (ADR 0004).
- Agents must not push, apply hosted migrations, deploy functions, configure production, spend Firecrawl
  credits, add paid services, or enable site-run creation in the public API/UI without explicit approval.

## API credit consumption

- Firecrawl M4.9 (2026-12-05, approved budget 50 requests / 50 credits): 10 requests / 10 credits (account balance
  987 → 977, checked with the free credit-usage endpoint). One homepage run and two 4-page site runs of the team site.
- Firecrawl: 3 requests / 3 credits total (M4.0 spike, 2026-11-30). Zero from M4.5a to M4.8. Integration runs use a local fake
  provider replaying the recorded responses, kept outside the repository in the local agent scratchpad of session
  `08792713…` (`spike/fc-1..3.json`, `integration/`). They can be lost on temp cleanup; copying them to a
  git-ignored folder is advisable.

- Google Search Console and DataForSEO (M5, through 2026-12-06): zero requests, zero spend.
- Firecrawl 2026-12-09 (workspace rebuild after the reset): 5 requests / 5 credits reported (`provider_usage`), one
  homepage run and one 4-page site run of `mafazstudios.netlify.app`, started by the user through the normal UI.
  **Authorization history:** this document listed that audit under "Pending approvals" at the time; no written
  approval was recorded before the spend. The user acknowledged the actual usage on 2026-12-10. That acknowledgement
  is not an approval of any future Firecrawl request.
- Google Search Console (free API, no spend): 2026-12-07 three syncs; 2026-12-09 two syncs, 18 requests in all.
- 2026-12-10: regression session, zero external requests. Live acceptance session (user in the browser): free Google
  Search Console requests only (two 18-request syncs, 2 URL inspections, property listings). Firecrawl and
  DataForSEO: zero. Spend: zero.
- Gemini API (free tier, M5 AI, 2026-12-10): 10 pipeline attempts and 13 direct diagnostic `generateContent` calls,
  plus free model listings. Details in "M5 AI Intelligence" at the top. Spend: zero. No billing account is enabled.

## Pending approvals

1. **M5 release gates** (`m5-seo-intelligence.md` §11): the consent-screen verification, a production encryption
   key, hosted migrations (now 4 + 3 M5 migrations) and the `search-console` and `inngest` deploys. Each needs
   explicit approval.
2. **DataForSEO** (the brief's part): an account and a spend cap. Not used by seo-v2.
3. **Production release gates** listed above: each needs explicit approval (deployment, hosted migrations,
   production auth).
4. **Optional:** bring the hosted development project up to date (M4 to M9). Local development does not need it.
5. **M6 release gates:** a first connection to a real (HTTPS) WordPress site, each with explicit approval; hosted
   migrations `20261221090000/090100` and the `wordpress` and `inngest` deploys; a production encryption key.
6. **M5 AI release gates** (`m5-ai-intelligence.md` §10):
   - a paid or enterprise AI tier, with data-use terms and a currency budget;
   - hosted migrations and the `seo-ai` deploy;
   - a privacy notice.

   None is needed for local development.
7. **M7 release gates:**
   - hosted migrations `20261222090000/090100/090200`;
   - the `search-console`, `seo-ai` and `inngest` deploys (the hourly schedule calls Google Search Console for every due
     project);
   - a production encryption key;
   - a paid AI tier, if the alert explanation is offered beyond the owner's demonstration project.

   Each needs explicit approval.
8. **M8 release gates:** hosted migrations `20261223090000`, `20261224090000` and `20261225090000`, and the `search-console`,
   `seo-ai` and `inngest` deploys (the schedule reads Google's public status feed every three hours).
9. **M9 release gates** (ADR 0012): publish the crawler information page that the user agent names, approve the release,
   check the CPU limit on the hosted runtime, hosted migrations `20261226090000/090100`, and the `competitors`, `seo-ai`
   and `inngest` deploys.

   Each needs explicit approval.

## Exact next actionable step

M9 is the latest milestone, and no later one is chosen or started. As recorded here, these are open, in this order:

1. **The user's own check of M9 and M8** on the local stack, with `docs/testing/competitors-local.md` and
   `docs/testing/algorithm-updates-local.md`. Record the result here.
2. **The remaining live AI checks**, on the demonstration project. The limit window that stopped them ended on
   2026-12-11, and the prompts are now `ai-v5`:
   - strategy, and one Copilot question (neither has ever succeeded live);
   - regenerate the summary and the action plan, and confirm that the text is complete;
   - run the homepage optimizer again and read `validation.withheld`.

   They are explicit user actions in the UI, or approved runs, and count against the limit of 10 per project in 24 hours.
3. **The user's choice of what comes next:** a new milestone, or the production release gates. Before any launch, the
   public marketing copy needs a review, because it describes features that are not built.

The live validation of alerts and update results waits for a property with search traffic.
