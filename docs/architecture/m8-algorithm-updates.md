# M8: Google algorithm updates, impact analysis and recovery (as built, local development)

Status: built for local development (2026-12-14). Not deployed. Decision record: ADR 0011. Local validation:
`docs/testing/algorithm-updates-local.md`.

## 1. What it does

1. **Ingests Google's official announcements** from the Google Search Status Dashboard feed
   (`https://status.search.google.com/incidents.json`): core, spam and other ranking updates, Discover updates, and
   crawling, indexing and serving incidents. Nothing else is a source: industry speculation is never listed.
2. **Assesses each update for each project** from the project's own final Search Console data with deterministic
   rules (`impact-v1`): decline, improvement, no material change, mixed, insufficient data, pending or not applicable.
   No score.
3. **Shows where it changed**: pages, queries, devices, countries and saved keywords, linked to the SEO Pages and
   Keywords views.
4. **Investigates** with graded evidence items (observed, supported, possible, insufficient), each with source,
   relevance and limitations. Competitors, backlinks, penalties, manual actions and ranking factors are never
   asserted: they are listed as not measured.
5. **Builds a recovery plan** (immediate, short term, monitoring). Items become ordinary Action Plan tasks
   (`seo_tasks.source = 'algorithm_update'`); only SEO title and meta description items are executable, through the
   M6 approval and compare-and-swap path. Nothing changes a website automatically.
6. **Tracks progress** with implementation (task status) separate from performance (equal-window comparison of the
   latest final days with the baseline). The product never calls a site "recovered".
7. **Optional AI Recovery Advisor** (`seo-ai` kind `recovery`, prompt `ai-v4`) on request only; the deterministic
   assessment stays the source of truth and the feature is complete without AI.

## 2. Data model (migration `20261223090000_algorithm_updates.sql`)

| Table | Scope | Browser access |
|---|---|---|
| `search_updates` | global (no tenant data); unique `(source, external_id)` | `select` of listed columns (not `content_hash`) |
| `search_update_revisions` | global, append-only (no update/delete even for `service_role`) | `id, update_id, revision, changed, recorded_at` |
| `search_update_sync` | global ingestion state with a lease | no lease columns |
| `seo_update_assessments` | one per (project, update); RLS `is_member` | masked `result_display`; not `result`, `generation` |
| `seo_recovery_items` | team decisions per (project, update, item key); RLS `is_member` | not `updated_by` |
| `seo_impact_reservations` | manual-assessment reservation | none |

All writers are `service_role`-only functions. Members read through two security-invoker RPCs with explicit column
lists: `seo_search_updates(project)` (timeline, sync state, data range, assessment summaries) and
`seo_search_update(project, update)` (update, revisions, masked assessment, decisions, overlapping updates, alerts and
audits since the baseline). Another tenant's project returns `not_found`; the shared update holds no tenant data.

## 3. Ingestion (`_shared/seo/updates/`)

- Inngest cron `search-updates-sync` (`41 */3 * * *`, concurrency 1).
- Lease: `search_updates_sync_begin` claims it in one statement (exactly one of simultaneous callers);
  `search_updates_store` stores the whole validated feed atomically and releases it; `SU001` when the lease was lost.
- Fetch: 15 s timeout, no redirects, HTTP 200 and JSON only, 1 MB cap; codes `FEED_*`. A failure is recorded and keeps
  every stored update. Updates that age out of the feed are never deleted.
- Parsing: product id → kind (title consulted only for Ranking), Pacific dates (Search Console days), plain text,
  documentation links only on `google.com`; malformed entries are skipped; all-invalid → `FEED_FORMAT_CHANGED`.
- Idempotency and corrections: a SHA-256 content hash per incident. Same hash → unchanged; a different hash → a new
  revision with the changed fields and the previous version in `search_update_revisions`.

## 4. Impact rules (`impact-v1`, `_shared/seo/updates/impact/`)

- **Windows** (equal length in whole weeks, so the same weekdays): final = 28 days after the rollout end vs the 28
  days before the start; early = 14 or 21 days when 14–27 days have passed; pending = ongoing or fewer than 14 days
  after the end, with a preliminary comparison of the latest whole weeks (no classification). Rollout days are
  excluded and shown as daily averages. Discover: not applicable. Updates older than 480 days are skipped.
- **Material change** reuses M7 (`eligible`, `large`, `directionOf`): change ratio and position thresholds and volume
  minimums scaled to the window, from the project's monitoring thresholds. A metric must also move consistently on at
  least ⌈L·5/7⌉ days against the same weekday's baseline mean.
- **Classes**: any missing day in either window → insufficient data (never zero); no data → insufficient; material
  changes in both directions, or site unchanged with pages materially in both directions → mixed.
- **Context**: overlapping official updates (their effects cannot be separated), seasonality (the same windows 364
  days earlier, when collected), Search Console truncation, progress (latest window vs baseline once it no longer
  touches the rollout).
- **Concurrency**: the generation comes from `seo_monitoring_begin`, taken before inputs load;
  `seo_store_update_assessments` (advisory lock per project) refuses an older generation or older `data_through`.
  Manual assessments: `seo_impact_reserve` (atomic, 120 s), released on failure. Assessments run after each sync
  (worker step `update-impact`, never fails the sync) and on request (`search-console` action `assess_updates`).

## 5. Recovery decisions and tasks

- `search-console` action `recovery_item` → `seo_recovery_item_save` (role re-checked in SQL `MS001`, unknown item
  `P0002`, item with a task `RC001`): dismiss, restore, edit the action, note.
- `seo-ai` `task_create` with `{ type: 'recovery', updateId, key, actionType? }` builds the task on the server from
  the stored item (source ref `<update>:<key>[:<action type>]`, deduplicated by `seo_tasks_open_source`) and records
  `task_created`. An executable task still needs a proposed value and approval in the Action Plan (M6).

## 6. AI Recovery Advisor

Evidence `U1` (update), `A1` (assessment, with before/after/change figures), `UC*` (contributors), `IV*`
(investigation), `RI*` (recovery items) and the assessment's limitations. Output: summary, facts, hypotheses (must
be hedged), actions, cannot-tell. Server checks (`validate-recovery.ts`, `claims.ts` `recoveryAttribution`) remove
ranking-factor claims, claims about what an update targets, penalties (except as a check), competitor and revenue
claims, recovery timelines and unhedged causes. The checks are heuristic (regular expressions). Same free-tier gates
and daily limits as M5.

## 7. Frontend

SEO Intelligence tab **Algorithm Updates** (`/seo/updates`): source and freshness, project data range, timeline with
type and rollout-status filters. An update (`?update=`) has three areas (`?area=`): Impact (figures, daily chart
with phase bands and table view, breakdowns, context, method, limitations), Investigation (by level) and Recovery
plan (decisions, progress timeline, optional AI). All states: loading, error, empty, not assessed, populated.

## 8. Known limitations

- The live Gemini path for `recovery` was not called (it needs explicit user action and counts against limits).
- The only real property has no traffic: real assessments say insufficient data; directional results were validated
  on synthetic projects anchored on real update dates.
- Breakdowns list at most 15 pages and queries; Search Console row limits can make them incomplete (stated).
- Seasonality needs data from a year earlier; most new projects do not have it.
