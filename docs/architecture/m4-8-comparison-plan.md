# M4.8 Historical comparison experience: plan

Status: **approved** (2026-12-05, all seven decisions). Part A safeguards are built (`272a1ba`). Implemented as
M4.8a–d (see `docs/DEVELOPMENT_STATUS.md` for what was built, measured and tested). M4.9 is not started. Public
site-run creation stays disabled.

**Deviations from this plan, made during M4.8a:**
- `audit_compare` gained `p_sort` (`class`, `severity`, `title`) as a seventh argument with a default, so its signature
  changed (§7 said "same signature"). The six-argument function is dropped in the same migration: exactly one function
  remains, existing calls (positional, or named without `p_sort`) still resolve, grants are re-created explicitly and
  the privilege inventory is updated.
- A `fingerprint` filter (1–50 digests) was added so a shared detail link (`item=`) opens its compared finding on any
  page of the list. It is applied like the other filters and never changes a classification.
- The attribution filter of §7 is named `source` (`website`, `limitations`), as on the Issues tab; items also carry
  `other_page_id` (the page with the same address in the other run, for one-sided findings) and both evidence levels.
- URL parameters are `base` and `current` (not `run`), so they never collide with the audit's `run` parameter.

**Deviations made during M4.8b–d:**
- The run header's "Change" menu entry of §3 was not built: comparisons start from Analysis History ("Compare
  analyses", "Compare with previous" per run) or a shared URL. "Compare with previous" is offered for runs whose
  previous same-scope run is in the loaded history pages; the comparison page itself loads more history as needed.
- Skipped pages with reasons were added to History in M4.8b (planned for M4.8d), since the run facts needed them.
- The detail panel finds an item not on a loaded page with the `fingerprint` filter (one request, limit 1).

## 1. What exists today (Part B inspection)

**`public.audit_compare(project, base_run, run, filters, cursor, limit)`** (migration `20261210090100`; helpers
hardened in `20261211090000`). Security invoker under RLS, explicit grants (`authenticated`, `service_role`).

- **Compatibility:**
  - both runs belong to the project and have succeeded;
  - same scope;
  - the base run is strictly older;
  - otherwise the result is `incompatible` with a reason (`same_run`, `run_not_succeeded`, `scope_differs`, `base_not_older`).
  - Partial runs are allowed and reported as limitations.
- **Pairing:** findings are matched by fingerprint (full outer join). Unmatched findings are reassessed against the other run with `audit_internal.reassessment`, which requires the same rule version, an executed rule and the same extractor where the rule is extractor-sensitive, plus kind-specific evidence (page status, fetch, signals, sitemap membership, groups, links, robots, canonical, hreflang, pairs, orphans).
- **Seven classes.** The six named in the brief, plus `superseded` (added in M4.6.1):

| Class | Established when | Evidence returned on the item |
|---|---|---|
| New | only in the newer run; the base run had the evidence to observe it (`ok:` or `changed:`) | `basis` code |
| Not comparable new | only in the newer run; the base run lacked that evidence | `reason` code |
| Persistent | in both runs, same rule version | both finding ids, both attributions (an attribution change is counted) |
| Rule changed | in both runs, different rule versions (never new or resolved) | `base_rule_version`, `rule_version` |
| Resolved | only in the base run; the newer run has the required evidence (`ok:`) | `basis` code |
| Superseded | only in the base run; the newer run shows a different failure of the same page | `basis` = `different_failure` |
| Not reassessed | only in the base run, without that evidence | `reason` code |

- **Response:**
  - runs: id, created_at, partial, manifest source, extractor version;
  - coverage: base and compared pages fetched, base pages reassessed, extractor compatibility, limitations;
  - counts: `total`, `by_class` and `reasons` (unfiltered), and `attribution_changed`;
  - one cursor page of items (masked `page_url` only), ordered by class, severity, title and fingerprint;
  - `total` is the exact filtered count.
- **Filters:** class, severity, category. There is **no search**, no page id per run and no per-class count under the other filters.
- **Client:** `getComparison` (`src/lib/api/auditComparisonApi.ts`) with zod `comparisonSchema` (`auditLinkSchemas.ts`). There is no screen yet.
- **Rule manifests:** `audit_internal.run_manifest(run)` gives rule versions per run (homepage v1 built in). A run without a manifest (site runs before M4.6) supports neither new nor resolved (`rule_version_unknown`).

**Run data available for an overview:**
- `audit_run_overview` per run (26 ms at 300 pages) gives:
  - scope, partial, engine version, manifest source and robots status;
  - pages fetched, failed and skipped (summary);
  - skipped by reason (summary `crawl_limitations`);
  - link stages;
  - website findings vs limitations.
- `audit_history` gives per run: status, partial, pages done, and summary pages fetched and failed, findings total and limitations total. It does **not** give pages skipped, skip reasons, engine version or manifest source.

## 2. Performance findings (Part D)

Measured on the local stack, seeded with `scripts/bench/audit-seed.sql`:
- 300 vs 300 pages, 18,300 classified rows (12,200 persistent, 2,648 new, 2,641 resolved, 409 not reassessed, 402 not comparable new);
- through PostgREST with RLS, 15 iterations per scenario after 2 warm-ups (previously 5).

The raw output is in the session scratchpad and not committed.

| Scenario | Today p50 / p95 (ms) | With fix p50 / p95 (ms) |
|---|---|---|
| First page (25) | 2054 / 2650 | 899 / 1031 |
| Next page (cursor) | 1963 / 2232 | 918 / 1086 |
| Page 5 (cursor) | 2280 / 3406 | 960 / 1093 |
| 100 per page | 2032 / 2951 | 923 / 1106 |
| Class: resolved | 1885 / 2052 | 848 / 885 |
| Class: not reassessed | 1906 / 2450 | 857 / 955 |
| Class + severity + category | 1877 / 2001 | 869 / 1041 |
| Counts only (limit 1) | 1922 / 2049 | 897 / 1136 |
| 3 / 5 / 10 concurrent, p50 | 2220 / 2659 / 4316 | 1062 / 1223 / 2053 |
| Cold (DB restarted), first call | – | 1775–2057 |

- **Cost is the same for every request.** Each request classifies all 18,300 rows, because both the sort (class first) and the counts need every class. Page number, limit and filters barely matter.
- **Root cause.** The `paired` CTE is not materialized, so PostgreSQL inlines the `evidence` expression into each of its 2–3 references:
  - `pg_stat_user_functions` shows 1,145 `site_reassessment` calls for 400 unmatched site-rule findings;
  - 1.63 s of the 2.04 s total is in `site_reassessment`;
  - the joins take 120 ms;
  - RLS adds about 0.4 s compared with a superuser call.
- **Fix.** Make it `paired as materialized`: a one-word change.
  - The outputs are identical: equal first page and counts, and an equal md5 for a filtered page of 100.
  - In alternating A/B calls in one session the median dropped from 1,931 ms to 894 ms.
- **Remaining hot spots** (after the fix, about 0.9 s):
  - `keys_reassessed` for group and pair rules: about 0.6 ms per call;
  - RLS subplans;
  - classification of the page-signal rules.
- **Scale.** Runs are capped at 300 pages (coordinator `least(..., 300)`), so this is the current worst case.
- **Isolation.** A member of another organization comparing these runs gets `not_found`.

**Recommendation (no new infrastructure):**
1. Ship the materialized CTE in M4.8a.
2. Cache comparisons on the client:
   - a comparison of two succeeded runs is immutable, so `staleTime: Infinity`;
   - the key is `['audit', projectId, 'compare', baseRunId, runId, input]`;
   - the counts of the first response are kept for the header while the filters change.
3. Show a loading state that names the work ("Comparing 15,250 and 15,250 findings…").
4. Do not prefetch: each prefetch costs the full 0.9 s on a shared database.

**Snapshots are not proposed.** A persisted comparison table would bring pages to about 30 ms. But it needs:
- a new table with RLS and column grants;
- a service-role writer (an Edge Function or job);
- invalidation when `rule_evidence` or the engine changes;
- storage of about 18k rows per compared pair.

Revisit only if the warm p95 exceeds 1.5 s after the fix, or if the page cap rises.

## 3. Navigation (C1)

- Route: `/app/p/:projectId/audit/compare?base=<run>&run=<run>`. The History tab stays marked as current, and a breadcrumb reads "History › Compare runs".
- Entry points:
  - each succeeded History row: "Compare with previous", which opens the newest older succeeded run of the same scope;
  - a "Compare runs" button above the History list;
  - the run header's "Viewing run #… · Change" menu: "Compare with previous".
- Run picker:
  - two selects, "Baseline (older)" and "Current (newer)";
  - only succeeded runs of the same scope as the other selection;
  - the baseline lists only runs older than the current run, and the current run only runs newer than the baseline;
  - partial runs are listed with a "Partial" tag.
- Default pair: the latest succeeded run against the previous succeeded run of the same scope.
- The server stays the judge: an `incompatible` reply is shown as a plain explanation, never as an error page.
- URL state uses its own prefixes so it never collides with the issue filters:
  - `base`, `run`;
  - `cclass`, `cseverity`, `ccategory`, `cq`;
  - `item=<fingerprint>` for the open detail.
- Back and refresh restore everything. Malformed values are dropped, as in `parseLinkSearch`.
- Empty states:
  - fewer than two succeeded runs in total: "A comparison needs two finished analyses of the same scope";
  - no older run for the chosen current run;
  - a missing or foreign run id: "not found", with no hint whether it exists.

## 4. Screen layouts (C2–C4)

**Overview band.** Reads: compare(limit 25) plus two `audit_run_overview` calls.

```
Baseline  #12 · 3 Dec 2026 10:02 · Site · 285 of 300 pages fetched · Partial ⚑
Current   #15 · 4 Dec 2026 09:40 · Site · 285 of 300 pages fetched
Engine / rules: same extractor · manifests recorded for both   [limitations list, if any]
Coverage: 285 of 285 baseline pages fetched again (100%) — resolved and new need this evidence
```

Below the band are seven class tiles with exact counts:
- New;
- Not comparable new;
- Persistent (with "n changed attribution");
- Rule changed;
- Resolved;
- Superseded;
- Not reassessed.

Each tile filters the explorer. A fixed sentence beneath the tiles: "Fewer findings is not an improvement unless the
same pages were checked by the same rules. Resolved counts only findings whose absence was confirmed."

The screen shows no percentage change, health score or trend arrow.

For each run, a "Crawl coverage" table lists:
- pages discovered (sitemap URLs found), fetched, failed and skipped by reason;
- the partial flag;
- link targets planned and requested (Part A).

A value not recorded for a run shows "Not recorded".

**Finding changes explorer**
- Controls:
  - filters in one row: class chips with counts, severity, category, and search over title and masked page URL;
  - from 1024 px a table (class, severity, title, page, rule, versions);
  - below 1024 px, cards.
- Pagination: server cursor pages of 25, with "Showing 26–50 of 2,641 matching changes".
- Row badges: class name and reason in words, never color alone.

**Comparison detail** (sheet, `item=<fingerprint>`)
- Why it got its class, in plain language, from `basis` or `reason` (copy table in §5).
- Baseline finding and current finding side by side, each loaded with `audit_finding` for its own run:
  - masked evidence, description and recommendation;
  - affected pages via `audit_finding_pages`.
- Per class:
  - **resolved** shows the evidence of resolution, for example "The page was fetched again and answered 200; our own request confirmed it" (`availability_restored_confirmed`);
  - **not reassessed** shows the missing coverage, for example "The page was not fetched in the current run";
  - **rule changed** shows "Rule version 2 → 3";
  - **not comparable new** shows why the baseline cannot say whether the finding existed.
- Links:
  - "Open in baseline run" goes to `/audit/issues?run=<base>&finding=<id>`;
  - "Open in current run" goes to the same address for the current run;
  - "Open page" (per run) opens the page in that run.
- No raw evidence, original URLs or hashes. Fingerprints appear only in the URL.

## 5. Class and evidence mapping (copy source)

Codes are mapped in one client module, `comparisonModel.ts`. An unknown code from a newer server reads "Reason not
recognised (code)" and never changes the class.

| Code | Plain language |
|---|---|
| `ok:page_reassessed` | The page was assessed again and the issue was not found |
| `ok:availability_restored` / `…_confirmed` | The page now answers 2xx (confirmed by our own request) |
| `ok:page_fetched` | The page was fetched successfully this time |
| `ok:signals_collected` | The signals this rule needs were collected and the issue was not found |
| `ok:listed_and_reassessed` | The page is still listed in a complete sitemap read and was reassessed |
| `ok:destination_available` | The linked or declared address is now reachable |
| `ok:links_removed` | No page links to the address any more (complete link extraction) |
| `ok:declaration_changed` | The page no longer declares the canonical or alternate address |
| `ok:robots_allows_destination` | robots.txt now allows the address |
| `ok:group_members_reassessed` / `both_pages_reassessed` | All affected pages were reassessed and the group or pair is gone |
| `ok:orphan_rule_evaluated` | The page now has internal links (still listed in the sitemap) |
| `changed:different_failure` | The page now fails differently (for example 404 → 500) |
| `page_not_crawled`, `page_failed`, `page_not_2xx` | The page was not fetched, failed, or did not answer 2xx in the other run |
| `signal_incomplete` | The signals the rule needs were truncated or not collected |
| `own_status_not_checked`, `status_unknown`, `status_inconclusive`, `status_still_observed` | The page status could not confirm a change |
| `rule_version_unknown`, `rule_not_executed`, `rule_version_changed`, `no_reassessment_rule`, `extractor_changed` | The rule did not run the same way in both runs |
| `rule_not_evaluated`, `finding_limit`, `orphan_coverage_insufficient` | The site rule was not evaluated, or stopped at its 1,000-finding limit |
| `affected_pages_unknown`, `affected_pages_not_reassessed`, `group_changed` | The affected pages were not all reassessed, or the group changed |
| `link_coverage_incomplete`, `referring_pages_not_reassessed`, `destination_not_reassessed`, `robots_not_evaluated` | Links or their destination were not fully checked again |
| `declaration_unverifiable`, `subject_unrecognized`, `sitemap_membership_unverifiable` | The change cannot be verified from what was stored |

## 6. Coverage semantics (C2, C5)

- **Comparison coverage** = baseline pages fetched that were also fetched in the current run (`base_pages_reassessed`), over baseline pages fetched. It is shown as "n of m".
  - A percentage appears only next to both counts, never alone.
  - Coverage is per page, not per rule. Rule-level gaps appear as reasons on the items.
- **Limitations** (server list) are shown verbatim in words:
  - rule versions unknown;
  - extractor changed;
  - baseline or current run partial.
- **Website findings vs limitations:**
  - the comparison classifies all stored findings, and each item carries its attribution;
  - the explorer defaults to website findings, with an "Include limitations" toggle;
  - this needs an attribution filter (§7);
  - attribution changes on persistent findings are counted and labelled.
- **Never claimed:**
  - an improvement percentage or a health score;
  - "fixed" for not-reassessed findings;
  - "new problem" for not-comparable-new findings.

## 7. Proposed database and API changes (one migration, M4.8a)

1. **`audit_compare` v2**, with the same signature and the same grants:
   - `paired as materialized` (the performance fix);
   - filter `q`: title and masked page URL, through the existing `audit_internal.search_pattern`;
   - filter `attribution`: website or limitation;
   - item fields `base_page_id` and `page_id`, the page ids in each run (member-readable UUIDs) for page links;
   - `counts.matched_by_class`: per-class counts with every filter applied except class, for the chips.
   - `create or replace` keeps the grants; the privilege inventory is unchanged because the signature is the same.
2. **`audit_history`**, additive per item:
   - `engine_version`;
   - `rule_manifest_source`;
   - summary `pages_skipped` and `skipped_by_reason` (allowlisted reason keys from `crawl_limitations`; these are not sensitive).

   This closes the deferred skipped-page counts. Every field it reads is already member-readable.
3. **Unchanged:** no new table, no security definer function, no materialized view. The overview band uses two `audit_run_overview` calls.
4. **Client:** extend `comparisonSchema` and `historyItemSchema` (new fields optional for older servers), and add `useComparison` with the cache policy in §2.

## 8. Security and cache isolation

- All reads remain security invoker RPCs under RLS, and items carry masked display URLs only.
- `audit_finding` / `audit_finding_pages` already enforce the run and project. A detail for a run outside the project returns `not_found`.
- pgTAP:
  - a member of org B gets `not_found` for org A's runs;
  - a mixed pair (base from A, current from B) is refused;
  - the new filter values are allowlisted and malformed values raise `INVALID_FILTER`;
  - the cursor is bound to the filters, including `q`;
  - the items expose only the listed keys.
- HTTP probe: a member calling `audit_compare` with another tenant's runs gets `not_found`.
- Query keys start with `['audit', projectId, …]` and include both run ids. The existing cache clears in `src/lib/session.tsx` (sign-out and user switch clear everything; an organization switch removes every `audit` query) cover comparisons. No comparison data is stored outside TanStack Query memory.
- No raw evidence, original URLs, hashes or provider data reach the browser. Fingerprints are opaque hex digests already in the contract.

## 9. Responsive and accessibility strategy

- Layout:
  - run band and tiles stack below 640 px;
  - the explorer table switches to cards below 1024 px;
  - the detail sheet is full screen below 640 px.
- Class identity:
  - shown by text label and icon shape, never color alone;
  - only "New" uses the warning tone and "Resolved" the success tone, both with text;
  - "Not reassessed" and "Not comparable new" are neutral, so they never look like regressions or fixes.
- Accessibility:
  - semantic tables with captions; class tiles are links with their counts in the accessible name;
  - `aria-live="polite"` for "Showing …" and for the comparison progress;
  - keyboard: tiles, chips, rows and pager in order; the sheet traps focus and returns it to the row;
  - WCAG AA contrast for the existing tokens.

## 10. Test plan

- **pgTAP:**
  - v2 equals v1 on the existing `audit_compare_test.sql` fixtures (every class and reason), compared before swapping;
  - search, attribution filter and `matched_by_class`;
  - page ids belong to their run;
  - history gains the new fields;
  - isolation, mixed pair and filter validation.
- **Benchmark:** commit the comparison benchmark as `scripts/bench/audit-compare-bench.mjs`. Acceptance: warm first-page p95 ≤ 1.2 s at 300 vs 300 on this machine, and 5 concurrent p95 ≤ 1.6 s.
- **Unit (node test):**
  - URL round trip for `base`, `run`, `c*` and `item`;
  - copy for every code and for unknown codes;
  - the tiles show exact server counts;
  - no percentage or score text anywhere (regex over the rendered markup);
  - incompatible and empty states;
  - detail per class;
  - masked addresses are never links.
- **E2E (isolated local stack):**
  - History → Compare with previous;
  - change the pair; filter, search, paginate; open the detail; back and refresh restore state;
  - another tenant's run id shows not found;
  - reads per screen are bounded (compare once per filter change, overview twice);
  - layout at three widths and keyboard navigation.
- **Full validation:** typecheck, unit, build, pgTAP from a clean reset, HTTP probes, E2E, Deno checks and secret scan. The recorded 3-page integration crawl uses zero Firecrawl credits.

## 11. Submilestones (each reviewed before the next)

- **M4.8a: data layer.** The migration in §7, pgTAP, the probe, the benchmark script and before/after numbers, the client schemas and the hook. No screen.
- **M4.8b: Compare view and overview.** The route, the picker, History entry points and the empty or incompatible states; the run band, coverage, limitations and class tiles; History shows skipped pages and the compare actions.
- **M4.8c: finding changes explorer.** Filters, search and pagination; table and cards.
- **M4.8d: comparison detail and final validation.** The detail sheet with the why-copy, both evidence sides, affected pages and cross-links; the full validation suite and the status doc.

**Historical trends: deferred.**
- History has one row per run. Finding totals depend on:
  - pages fetched (the cap and partial runs);
  - rule manifests (rules added or changed);
  - extractor versions.
- A line across runs would connect incompatible observations.
- A trustworthy trend needs a series restricted to runs with the same scope, manifest and extractor, and to non-partial runs, plotted as separate points without interpolation.
- Proposed as a later, separately approved item.

## 12. Decisions requiring approval

1. **Migration in M4.8a:** `audit_compare` v2 (materialized CTE, `q`, attribution filter, page ids, `matched_by_class`) and additive `audit_history` fields. Same signatures and grants.
2. **Superseded:** shown as a seventh class with its own tile. The engine produces it, and folding it into Resolved or Not reassessed would misstate the evidence.
3. **No comparison snapshots or materialized infrastructure now.** Revisit at warm p95 > 1.5 s or if the page cap rises.
4. **Trends deferred** (§11).
5. **Route and default pair:**
   - route `/audit/compare` under History;
   - default pair: the latest succeeded run against the previous succeeded run of the same scope.
6. **Limitations in the explorer:** excluded by default (website findings), with a toggle.
7. **Discovered internal links (Part A):** stay unrecorded. Members cannot read `is_fragment`, and counting them would need a new grant or a stored counter. "Eligible" remains the first recorded stage.
