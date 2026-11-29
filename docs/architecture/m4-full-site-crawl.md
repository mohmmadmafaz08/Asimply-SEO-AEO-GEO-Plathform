# M4 — Full-site crawl: architecture notes (proposal, not implemented)

Status: proposal for review. Nothing here is built. Builds on M2 (runs, outbox, Inngest worker, usage, limits)
and M3 (Website Audit). Crawler, RLS and approval logic follow the repo rule: failing tests first.

## 1. Remove the browser-side bounds (1000 findings / 500 pages per run)

Today the audit loads up to 1000 findings and 500 pages per run and filters, sorts and aggregates in the browser.
For site crawls this moves to the database:

- **Schema** (new migration, backward compatible):
  - `analysis_findings.severity_rank smallint generated always as (case severity when 'critical' then 0 when 'high'
    then 1 when 'medium' then 2 else 3 end) stored` — text severity does not sort correctly.
  - Indexes: `(run_id, severity_rank, title, id)`, `(run_id, category)`, `(run_id, page_id)`;
    `analysis_pages (run_id, url)` exists; add `(run_id, http_status)` and `(run_id, word_count)` if filtered.
  - Optional `pg_trgm` GIN indexes on `analysis_findings.title` and `analysis_pages.url` for substring search.
- **Reads** (still RLS-protected, still always filtered by `project_id`):
  - Findings and pages: server-side filters (severity, category, status), search (`ilike` on title/URL with trigram
    index), sort, and **keyset pagination** (`(severity_rank, title, id) > cursor`), page size 50.
  - Summary RPC `analysis_run_summary(run_id)` (security invoker, so RLS applies): counts by severity, by category,
    pages by HTTP class, pages with findings. Replaces client-side aggregation; Overview and Audit Overview use it.
  - URL state stays the same (`q`, `severity`, `category`, `sort`), plus a `cursor`.
- **Migration path**: keep the current functions for homepage runs until the new endpoints are live; switch the
  hooks behind the same `auditApi` interface; remove the bounds and the truncation notice afterwards.

## 2. URL discovery

- Seed: the verified homepage (`buildVerifiedHomepageUrl`).
- `robots.txt` first: fetch via the pinned outbound client, honour `Disallow`/`Allow` for our user agent and
  `Crawl-delay`; read `Sitemap:` entries. If `robots.txt` cannot be fetched (non-404 error), stop the crawl
  (fail closed); 404 means no restrictions.
- Sitemaps: `/sitemap.xml` and those from `robots.txt`; follow sitemap indexes up to depth 2; cap entries read
  (e.g. 50 000) and response size; ignore entries outside scope.
- Link discovery: from fetched pages (requires storing outbound link URLs per page, see §8), breadth-first.
- Firecrawl `map`/`crawl` endpoints are an option, but any URL they return is re-validated against scope before it
  is fetched or stored; we do not hand scope decisions to a third party.

## 3. Crawl scope restrictions

- Only hosts equal to the verified domain or its `www.` variant (same rule as M2 redirects). No subdomains unless
  separately verified.
- Only `http`/`https`, default ports; no credentials in URLs.
- Exclude by default: non-HTML extensions (pdf, images, archives), `mailto:`/`tel:`, fragments, known session/tracking
  parameters; respect `robots.txt` and `noindex`/`nofollow` meta for discovery.
- Optional include/exclude path prefixes per project (validated, stored server-side).

## 4. Page limits, budgets and cost controls

- `analysis_runs.page_limit` (already exists, 1–500 check) set from plan + project setting; `scope = 'site'`.
- Per-organization limits in `organization_usage_limits`: max pages per run, max site runs per day, max provider
  requests per 30 days (already enforced for requests). Checked in `create_analysis_run` **and** before each batch in
  the worker (a run stops at the budget with status `succeeded` + `partial = true`, or `failed` with
  `BUDGET_EXHAUSTED` if nothing was fetched).
- Provider usage recorded per request (existing `provider_usage`, idempotent keys `run:url:attempt`); credits stored
  only when the provider reports them (M2 confirmed Firecrawl reports `creditsUsed` for scrapes).
- Concurrency per domain = 1–2 requests, with delay ≥ `Crawl-delay` (rate limit per domain, Inngest `throttle`).

## 5. URL normalization and deduplication

- Normalize: lowercase scheme and host, strip default port and fragment, resolve `.`/`..`, remove known tracking
  params, sort remaining query params, keep trailing-slash policy consistent per site.
- Store `normalized_url` and a hash; unique `(run_id, normalized_url)` (pages are already unique on `(run_id, url)`).
- Record redirects: requested URL, final URL; dedupe on final URL; canonical tags recorded as observed data only.

## 6. Multi-page orchestration (Inngest)

- `analysis-run` becomes a coordinator: discover → enqueue page batches (fan-out events
  `analysis/page.batch.requested` with stable IDs `run:batch-n`) → each batch fetches and evaluates N pages
  (steps per page so retries skip completed pages) → coordinator waits for batches (`step.waitForEvent` or counters)
  → site-level rules → complete.
- Progress persisted as `pages_total` (known after discovery) and `pages_done`; the UI shows "x of y pages" only from
  these stored numbers, plus the existing stage names.
- Idempotency as in M2: pages keyed by `(run_id, normalized_url)`, findings replaced per page, outbox for
  dispatch, reconciler for stuck runs (stale threshold scaled with page count).

## 7. Partial failure handling

- A page that fails (timeout, 5xx from the site, provider error) is stored as a page row with its error and no
  findings; it does not fail the run.
- The run fails only when discovery fails, the budget is exhausted before any page succeeds, or the failure ratio
  exceeds a threshold (e.g. > 50 % of attempted pages); otherwise it succeeds with `pages_failed` recorded and shown.
- Provider-wide errors (invalid key, credits exhausted) stop the run early as non-retryable.

## 8. Site-wide findings aggregation

- Page-level rules stay as they are. New site-level rules run after all pages (e.g. duplicate titles/descriptions
  across pages, orphan pages from sitemap not linked internally, broken internal links) and write findings attached
  to a site-level pseudo-page or with `page_id` null plus an `affected_pages` relation table.
- Requires storing outbound internal link targets per page (`analysis_page_links(run_id, from_page_id, to_url,
  to_normalized_url)`), bounded per page.
- Aggregation via the summary RPC (§1), not in the browser.

## 9. Historical crawl comparison

- Compare two succeeded runs of the same project: findings matched by `(rule_id, normalized_url)` →
  new / resolved / persisting; page counts and severity counts per run. Computed by an RPC over indexed columns,
  never by loading both runs into the browser. Runs stay immutable.

## 10. SSRF protection and safe URL handling (applies to every fetch we make)

Per `CLAUDE.md`: http/https only; resolve the hostname and block private, loopback, link-local and reserved ranges
(IPv4 and IPv6, including 169.254.169.254); connect to the validated IP (existing `outbound.ts`: `Deno.connect`
to the IP + `Deno.startTls` with the hostname); follow redirects manually with a cap and re-validate every hop;
cap response size, time, depth and page count; crawl only verified domains; respect `robots.txt` and rate-limit per
domain. URLs submitted to Firecrawl are validated the same way first, and every URL Firecrawl returns is re-checked
against scope before storage.

## Open questions for approval

1. Fetcher for site crawls: Firecrawl `scrape` per page (current, simple, cost per page) vs Firecrawl `crawl`
   (cheaper orchestration, less control) vs our own fetcher (`outbound.ts`, no provider cost, more code).
2. Default and plan page limits.
3. Whether to store link URLs (needed for site-level link rules) and the retention period.
