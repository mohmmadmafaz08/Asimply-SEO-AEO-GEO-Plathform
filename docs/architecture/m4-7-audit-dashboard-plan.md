# M4.7 plan: Website Audit dashboard (awaiting approval)

Status: plan only. No M4.7 screen, RPC or migration has been changed. Written 2026-12-04 after M4.6.1 and its final
safeguards (`1db77a3`). M4.8 (historical comparison experience) and M4.9 are out of scope.

## 1. What exists today (inspected)

**Frontend** (`src/features/audit/`, route `/projects/:id/audit/:tab?`): header with run status and start action,
four tabs (Audit Overview, Issues, Pages, Analysis History), finding and page detail as side sheets (`?finding=`,
`?page=`), issue filters in the URL (severity, category, website/limitations, sort, search), pages filters in local
state. TanStack Query with keys under `['audit', projectId, …]` (cleared on user or organization change), finished
results cached indefinitely, `live` snapshots always re-read. Every response validated by zod
(`src/lib/api/auditSchemas.ts`).

**Design system**: CSS variables in `src/index.css` (light and dark; accent `#5B5BD6`; severity colours
`--critical/--high/--medium/--low` with soft variants; `--success`), shadcn-style primitives in `src/components/ui`
(button, card, sheet, tabs, select, popover, tooltip, checkbox, switch, skeleton, accordion), audit primitives
(`SeverityPill`, `MetricTile`, `PageUrl`, `DetailSection`, `DetailRow`, `Pager`, `AttributionNote`), shared states
(`EmptyState`, `ErrorState`, `SetupPrompt`). 13 px body text, 8 px radii, hairline borders, tabular numbers.
`components/shared/DataTable` and `MetricCards` (Recharts) are client-side and unused by app code: not suitable for
server-paginated data.

**The eleven RPCs** (security invoker, RLS, masked `*_display` columns only, bounded cursor pages ≤ 100):

| RPC | Returns | Used by the UI today |
|---|---|---|
| `audit_run_overview` | run (status, stage, partial, timestamps, robots status, sitemap found/truncated, manifest source), finding counts (website / limitations, page / site, by severity, category, attribution), pages (total, fetched, failed, by status class), link targets (total, checked, unchecked, by outcome), stored summary (pages skipped, failed by attribution, omitted site findings, site-rule coverage, crawl limitations, link-check counts, broken links, duplicate groups, usage) | partly: the client schema keeps only some fields |
| `audit_finding_facets` | exact counts by severity, category, attribution, origin, rule for the current filters | no |
| `audit_findings` | findings page; filters severity, category, attribution, origin, scope, page, affects page, rule, search; sort severity/title | yes |
| `audit_finding` | one finding with masked evidence | yes |
| `audit_finding_pages` | affected / referring pages of a finding | yes |
| `audit_pages` | pages; filters search, status class, indexability, fetch status, in sitemap, has findings; sort url / status / findings / words | partly (search, has findings, sort) |
| `audit_page` | page detail incl. headings, canonical kind and masked URL, indexability and reasons, H1 count, lang, inlinks count, signal status, masked redirect chain | partly (reasons, lang, H1 count, redirect chain dropped by the schema) |
| `audit_history` | runs with summary counts | yes |
| `audit_link_targets` | link-checked targets with outcome, status, masked final URL, observations, referring-page count; filter outcome, search | no (client exists) |
| `audit_link_referrers` | pages linking to one checked target, with occurrences | no (no client) |
| `audit_compare` | historical comparison | no (M4.8) |

**Not readable by members** (ADR 0005) and not needed for M4.7 unless a decision below says otherwise:
`meta_robots`, `x_robots_tag`, `hreflang`, `structured_data_types`, `social`, link targets' `to_url`, anchor text.

## 2. Navigation and information architecture

```
Website Audit  (header: domain · scope · viewed run · status · Run again)
├─ Overview       what the latest (or chosen) run found, how complete it is, what to fix first
├─ Issues         every finding: filter, search, page through, inspect evidence
├─ Pages          every stored page: status, indexability, links, findings; page intelligence sheet
├─ Links          internal link verification: outcomes, evidence, referring pages        (site runs)
├─ Indexability   indexability, noindex, canonical, robots, hreflang, structured data    (site runs)
└─ History        runs of this website; open any successful run
```

- Tabs stay URL routes (`/audit`, `/audit/issues`, `/audit/pages`, `/audit/links`, `/audit/indexability`,
  `/audit/history`); `?run=` keeps the viewed run on every tab. Detail sheets stay URL state: `?finding=`, `?page=`,
  new `?target=` (link check id).
- Cross-links carry filters: an Overview tile opens Issues or Pages pre-filtered (e.g. "Confirmed broken links" →
  Links with `outcome=confirmed_broken`; "Non-indexable pages" → Indexability).
- Issues and Pages filters move fully into the URL (Pages filters are local state today), so every view is
  shareable and survives refresh. Cursor position stays out of the URL (a refresh returns to page 1, as today).
- Homepage-only runs: Links and Indexability show a "not available for homepage-only analysis" state (the
  homepage engine never collected these signals); they are not hidden, so navigation stays stable.

## 3. Screens

### 3.1 Overview

```
┌ Run strip ──────────────────────────────────────────────────────────────────────────────┐
│ Succeeded · completed 4 Dec 14:02 · 3 min 12 s · Website · 48 fetched · 2 failed · 11 skipped (page limit) │
│ robots.txt found · sitemap 63 URLs (complete) · rules: manifest v2 · [Partial analysis] badge if partial    │
└─────────────────────────────────────────────────────────────────────────────────────────┘
┌ Website findings 37 ──────────┐┌ Confirmed broken links 3 ┐┌ Non-indexable pages 5 ┐┌ Duplicate groups 2 ┐
│ ▇▇▇▅▅▃▃▃▁ crit 2 high 9 …     ││ on 4 referring pages      ││ of 48 fetched          ││ 6 pages             │
└───────────────────────────────┘└───────────────────────────┘└────────────────────────┘└─────────────────────┘
┌ Fix first (website findings, severity order, 8) ───────────┐┌ Crawl coverage ─────────────────────────┐
│ ● High  Page returns 404 …  /pricing/old   Confirmed  ›    ││ HTTP status   2xx 44 · 3xx 1 · 4xx 2 …  │
│ ● High  Broken internal link … 3 pages     Confirmed  ›    ││ Indexability  indexable 41 · non 5 · …   │
│ …                                  View all 37 issues ›    ││ Link checks   112 targets: 96 checked … │
└────────────────────────────────────────────────────────────┘└─────────────────────────────────────────┘
┌ Findings by category (page-level · site-wide · limitations) ┐┌ What this analysis could not assess ────┐
│ table: category · website page · website site-wide · total  ││ 11 pages skipped (page limit), 2 failed  │
│                                                             ││ rules not evaluated + reason (coverage)  │
│                                                             ││ 14 site findings detected, not stored    │
└─────────────────────────────────────────────────────────────┘└─────────────────────────────────────────┘
```

- Four headline tiles, at most: no separate tile per severity (today six tiles); severity is one stacked bar with
  counts. Every number links to the list it counts.
- "Fix first": website-attributed findings, server order (severity rank, then rule), 8 rows, evidence level shown.
  Never an aggregate score.
- Crawl coverage: three labelled distribution bars with the counts as text (bars are aria-hidden; the counts are a
  list). HTTP status classes and indexability states, link-check outcome groups.
- Limitations panel: skipped pages by reason, failed pages by attribution, site rules not evaluated with the stored
  reason (`site_rule_coverage`), omitted site findings (detected vs stored), analysis-limitation findings count.
- Partial or live runs show a notice above the tiles (exists today).

### 3.2 Issues (advanced issue explorer)

- Desktop (≥ 1280 px): filter rail on the left with exact counts from `audit_finding_facets` (severity, category,
  source: website issues / analysis limitations, origin: page / site-wide, evidence level, rule); toolbar with search
  and sort; table: issue (title, rule name), severity, category, evidence level, location (masked page URL or "n pages,
  site-wide"), attribution note. Below 1280 px the rail becomes a "Filters (n)" sheet; below 768 px rows become cards.
- Header line: "37 website issues · 6 analysis limitations · 14 further site-wide findings detected but not stored"
  (stored vs omitted counts from the overview summary).
- Source switch as a segmented control with counts: Website issues | Analysis limitations | All.
- Evidence levels (decision 2): **Confirmed** (verified by repeated or our own requests: e.g. confirmed broken link,
  website-attributed availability), **Observed** (deterministic reading of the page: missing title, noindex in
  sitemap), **Advisory** (thresholds and similarity heuristics: title length, thin content, near duplicates, orphan
  candidates). Filtering by level maps to the `rule` filter (no RPC change).
- Detail sheet: what was observed (description + labelled evidence values; nested evidence as a compact
  key/value table, still capped), evidence level with its meaning, affected pages (or "referring pages" for link
  rules), why it matters and recommended action from the rule catalog (extended from 12 to all 38 rules), rule id
  and version, detected time, links to the page sheet.

### 3.3 Pages and page intelligence

- Pages list: filters (search, HTTP status class, fetch outcome, indexability, in sitemap, has findings), sort (URL,
  HTTP status, most findings, most words); columns: page (masked URL + title), HTTP, indexability, depth, words,
  internal / external links, findings (+ site-wide), sitemap.
- Page sheet (wider on desktop, full screen on mobile), sections in this order:
  1. **Fetch**: HTTP status, fetch outcome or error code with attribution, final URL, redirect chain (masked).
  2. **Metadata**: title and meta description with character counts.
  3. **Headings**: outline with skipped levels flagged, H1 count.
  4. **Canonical**: kind (self, other, missing, multiple, invalid) and masked target.
  5. **Indexability**: state and each reason in plain language (noindex in rendered or source meta, noindex
     header, canonical points elsewhere, non-2xx status).
  6. **Links**: internal and external counts, incoming internal links (count, and the referring pages list; decision
     1b), language (`lang`).
  7. **Content**: words in main content and their source.
  8. **Findings on this page** and **site-wide findings listing this page** (paged, exist today).
  9. **Signal collection**: each family with its state.
- Every value shows one of four states with the same component (`ObservedValue`): **Measured**, **Truncated**
  (a partial value, labelled), **Unavailable** (collection failed), **Not checked** (not collected by this run or
  engine). "Not found" stays distinct from "not collected" (exists today for title and description).

### 3.4 Links (internal link explorer)

- Outcome summary from `overview.link_targets.by_outcome` and the summary's eligible / planned counts: "112
  eligible targets, 96 checked, 16 not checked (budget)".
- Outcome groups as filter chips with counts: Confirmed broken, Redirected, Access restricted, Rate limited,
  Temporarily unreachable, Robots blocked, Not checked (unchecked, budget skipped, out of scope, open), Inconclusive,
  Reachable. Copy states the rule: a link is called broken only after two matching 404/410 observations; 401/403,
  429, 5xx, timeouts and refusals are never called broken.
- Table: target (masked), outcome, HTTP status, final URL (masked), via redirect, requests, observations, referring
  pages. Search on the masked URL.
- Target sheet (`?target=`): outcome explanation, error code in plain language, request and observation counts,
  broken-via-redirect, referring pages (`audit_link_referrers`, paged; occurrences per page; links to page sheets),
  related findings (rule filter).

### 3.5 Indexability

A view over existing data, labelled throughout as technical observations, never as Google indexing status or
rankings ("Index status needs Search Console, not connected").

- Indexability distribution (indexable, non-indexable, unknown, not collected) and the reasons table (decision 1a).
- Non-indexable pages list (`audit_pages` with `indexability=non_indexable`), with reasons (decision 1a).
- Sections linking to filtered Issues: noindex (`indexability` category), canonical issues (`canonical` category),
  robots (pages skipped by robots from crawl limitations; robots-blocked link targets; "blocked by robots but
  linked" findings), hreflang (`international` category), structured data (`structured_data` category).

### 3.6 History

Existing behaviour stays (paged runs, open any successful run, latest marked, viewed run highlighted). Improved
run summary columns: pages fetched / failed / skipped, website issues vs limitations, partial marker, duration. The
header gains "Viewing run #ab12cd34 · Change" linking to History. No comparison UI (M4.8).

## 4. Metric → data mapping

| Metric | Source (RPC → field) | Change needed |
|---|---|---|
| Crawl status, completion time, duration | `audit_run_overview.run.status/finished_at/started_at` | client schema only |
| Fetched / failed / skipped pages | `overview.pages.fetched/failed`, `summary.pages_skipped`, `summary.crawl_limitations.skipped_by_reason` | client schema |
| Website findings by severity | `overview.counts.by_severity` (website only) | none |
| Page-level vs site-wide | `overview.counts.page_findings/site_findings` | none |
| Analysis limitations | `overview.counts.limitations`, `summary.pages_failed_by_attribution` | client schema |
| HTTP status distribution | `overview.pages.by_status_class` | none |
| Indexability distribution | not returned today (`analysis_run_summaries.pages_by_indexability` exists for site runs only) | decision 1a |
| Link verification coverage | `overview.link_targets.*`, `summary.link_targets_eligible/planned` | client schema |
| Confirmed broken links | `summary.broken_links`, `broken_link_source_pages`, `link_targets.by_outcome.confirmed_broken` | client schema |
| Duplicate content groups | `summary.duplicate_groups` | client schema |
| Prioritised findings | `audit_findings` (attribution website, sort severity, limit 8) | none |
| Skipped-rule explanations | `summary.site_rule_coverage` (status, reason per rule) | client schema |
| Stored vs omitted findings | `summary.site_findings_stored/omitted/detected` | none |
| Filter counts | `audit_finding_facets` | client hook |
| Page detail extras | `audit_page.indexability_reasons/h1_count/lang/redirect_chain` | client schema |
| Incoming internal links (list) | not available (only `inlinks_internal` count) | decision 1b |
| Link outcomes, evidence, referrers | `audit_link_targets`, `audit_link_referrers` | client hook (+ schema for referrers) |

## 5. Components

**Reuse**: `SeverityPill`, `MetricTile` (restyled as a linked tile), `PageUrl`, `DetailSection`, `DetailRow`,
`Pager`, `AttributionNote`, `EmptyState`, `ErrorState`, `Sheet`, `Button`, `Input`, `Select`, `Popover`, `Tooltip`,
`Skeleton`, `useCursorPages`, `useDebounced`, `AuditHeader`, `StageList`, `HistoryTab`.

**New** (each < 200 lines, under `src/features/audit/components/`):
`RunStrip`, `KpiTile` (value, breakdown, link), `DistributionBar` (labelled counts, accessible list),
`CoveragePanel`, `LimitationsPanel`, `FacetRail` (+ mobile `FilterSheet`), `SourceSwitch`, `EvidenceLevelBadge`,
`ServerTable` (presentational table with header, rows, responsive card fallback; sorting and paging stay on the
server), `ObservedValue`, `SignalStatusTable`, `IndexabilityReasons`, `LinkOutcomeBadge`, `LinksTab`,
`TargetDetail`, `IndexabilityTab`, `InlinksList`. Models: `linkOutcomes.ts` (labels, groups, explanations),
`evidenceLevels.ts`, extended `ruleCatalog.ts` (all 38 rules).

## 6. Proposed RPC extensions (decision 1)

All security invoker under RLS, masked columns only, bounded, explicit grants (ADR 0005 pattern), added to the
privilege inventory, pgTAP (values, tenant isolation, masking, cursors) and the HTTP probes.

- **1a `audit_run_overview` (additive fields, same signature)**: `pages.by_indexability` (indexable, non_indexable,
  unknown, not_collected, from the page rows as `audit_pages` computes them), `pages.by_indexability_reason`
  (reason → pages; `http_status_*` grouped as `non_2xx_status`), `pages.by_canonical_kind`, `pages.in_sitemap`.
  `audit_pages` items gain `indexability_reasons` (readable column already). Existing clients ignore new fields.
- **1b `audit_page_inlinks(p_project_id, p_run_id, p_page_id, p_cursor, p_limit)`**: the fetched pages linking to a
  page (masked URL, title, HTTP status, occurrences), the same shape and cursor rules as `audit_link_referrers`.
- **1c (decision 3, approved as projections)**: `analysis_pages.hreflang_display` (masked alternates, at most 200;
  implausible language codes as `***`) and `structured_data_types_display` (schema.org-like names, at most 50; other
  values as `***`), returned by `audit_page` as `hreflang` and `structured_data_types` with `truncated_fields`.
- **Not proposed**: any raw or table access; outgoing link lists (would need a masked `to_url_display`).

## 7. Responsive strategy

- ≥ 1280 px: Issues with filter rail; full tables; detail sheets 640 px wide.
- 768–1279 px: rail → "Filters (n)" sheet; tables keep 4–5 columns (secondary columns move into the row's second
  line); tiles 2 × 2.
- < 768 px: card lists (existing pattern), tiles stacked, tabs scroll horizontally (existing), sheets full screen,
  pager buttons ≥ 40 px.
- Tables: horizontal scroll only as a last resort; masked URLs truncate with full value in `title` and in the sheet.

## 8. States

Each section loads and fails on its own (skeleton, inline error with retry), so one failed request never blanks the
dashboard. Empty: no run yet; zero findings ("no issues detected by the implemented checks", never "no issues").
Not configured: homepage-only run on Links / Indexability. Partial: partial-run and live-snapshot notices, "not
checked" states for values, omitted-findings notice. Errors keep the server code (e.g. stale cursor resets to page 1,
exists today).

## 9. Security

- Only the RPCs; no table reads from the browser; zod on every response; display columns only.
- Masked URLs: links open only when the masked URL contains no `***` (a masked URL is not the real address);
  otherwise text with a note (decision 4).
- Cache isolation: keys stay under `['audit', projectId, …, runId, input]`, cleared on user or organization change;
  final results cached, live snapshots re-read; run id always explicit (no "latest" key that could show an older run).
- New RPCs: invoker, explicit `grant execute` to `authenticated` only, inventory test updated in the same change.
- No new dependency; Recharts not needed (decision 5).
- Copy correction: the page sheet says "individual link URLs are not kept", but internal link targets are stored
  (readable by `service_role` only); it will say they are stored for checks but not shown.

## 10. Testing

- Unit: catalog covers every rule of the manifest (extends `tests/rule-manifest.test.ts`), evidence levels, link
  outcome groups and copy (no "broken" for non-confirmed outcomes), observation states, URL state parsing for new
  filters, distribution maths (counts, never derived from a partial list).
- Component (`tests/audit-ui.test.tsx` style): every screen in loading, empty, error, not-configured, partial and
  populated states; masked URLs not linked.
- API: schema tests for every new field and RPC (`tests/audit-api.test.ts`).
- pgTAP: overview additions against fixtures, `audit_page_inlinks` (values, cursor, tenant isolation, masking),
  privilege inventory.
- HTTP probes: new RPC refused for anon and other tenants.
- E2E (local stack, 3 viewports): tab navigation, deep links with filters, sheets open and close with the keyboard,
  focus return, filter rail / sheet, Links and Indexability on the fixture site run.
- Performance: requests per screen counted in E2E (targets: Overview ≤ 4 after the runs summary, Issues ≤ 2 per
  filter change, sheets ≤ 3); `scripts/bench` extended with the overview additions and `audit_page_inlinks` at 10 /
  100 / 300 pages; budget: overview p50 ≤ 50 ms at 300 pages (today 27 ms).

## 11. Sequence

| Step | Content | Review |
|---|---|---|
| M4.7a | Data layer: client schemas for existing fields, rule catalog (38 rules, evidence levels), link outcome model, migration for decisions 1a / 1b with pgTAP, inventory, probes, benchmarks. No visible change | yes |
| M4.7b | Overview (run strip, tiles, fix first, coverage, limitations) | yes |
| M4.7c | Issues explorer (URL filters, facet rail, source switch, evidence levels, detail sheet) | yes |
| M4.7d | Pages and page intelligence | yes |
| M4.7e | Links explorer | yes |
| M4.7f | Indexability view, History refinements, responsive and accessibility pass, E2E, final benchmarks | yes |

Each step: tests first for new server code, full validation suite, docs, one commit, stop for review. Zero
Firecrawl credits (fixtures and the recorded harness only).

**Status (2026-12-04)**: all eight decisions approved (decision 3 as masked / allowlisted projections, decision 8 as
review after a / b). M4.7a built: migration `20261212090000_audit_dashboard_projections.sql` (1a, 1b, 1c), client
contracts, catalog (`src/features/audit/catalog/`), `evidenceLevels.ts`, `linkOutcomes.ts`; results and
measurements in `docs/DEVELOPMENT_STATUS.md`. Evidence levels combine the catalog level with attribution and, for
rules confirmed by repeated observations (`needsObservations`), the stored evidence. M4.7b built: Overview as in
§3.1 (`overviewModel.ts`, `RunStrip`, `KpiTile`, `DistributionBar`, `CoveragePanel`, `LimitationsPanel`,
`FixFirst`, `EvidenceLevelBadge`), masked URLs as text (decision 4). The six-tab set moves to M4.7e/f with the
Links and Indexability content, so no tab shows a placeholder.

**Corrections after review (before M4.7c)**: evidence levels are derived on the server (`audit_internal.rule_levels`,
migration `20261213090000`), replacing the client derivation in decision 2, because a level filter must cover the whole
result set; `audit_finding_facets` counts are disjunctive; structured-data types use a maintained allowlist; hreflang
projections are bounded per entry and in the page detail. Details in `docs/DEVELOPMENT_STATUS.md`.

**M4.7c built**: Issues explorer as in §3.2, with two refinements: the evidence-level filter is a server filter
(`evidence`, not a rule mapping), and the default source is All (absent `source`), so existing links keep their meaning.

**M4.7d–f built**: Pages (§3.3), Links (§3.4, plus `audit_link_target` for the target panel), Indexability (§3.5,
no database change) and History (§3.6; skipped pages stay on the run Overview because `audit_history` does not
return them). Six tabs; details and measurements in `docs/DEVELOPMENT_STATUS.md`.

## 12. Decisions requiring approval

1. RPC extensions: (a) indexability and canonical distributions in `audit_run_overview` and reasons in
   `audit_pages` items; (b) new `audit_page_inlinks`. Without (b) the page sheet shows the incoming-link count only.
2. Evidence levels Confirmed / Observed / Advisory, kept in the client rule catalog (tested against the manifest);
   alternative: a server column in `audit_internal.rule_evidence` (needs a migration and an RPC field).
3. Hreflang alternates and structured-data types on the page sheet: defer (findings and counts only), or add
   masked / allowlisted projections (`hreflang_display`, `structured_data_types` readable).
4. Masked URLs: not clickable when they contain `***`.
5. Charts as labelled CSS bars with text counts (no Recharts); a time-series chart belongs to M4.8.
6. Six tabs as above (Links and Indexability as tabs, visible but "not available" for homepage-only runs).
7. Page detail stays a side sheet (wider), not a separate route.
8. Review after each submilestone (a–f) or after a / b and then f.
