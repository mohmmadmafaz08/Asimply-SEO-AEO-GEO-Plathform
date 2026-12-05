# M4: Full-site crawl and website intelligence engine

**Status: phases 4.0–4.4 done (2026-11-30 to 2026-12-01, see §15); 4.5 onward planned, not implemented.** It replaces the earlier M4 notes. It builds on M2
(runs, outbox, Inngest worker, usage, limits) and M3 (Website Audit). Per `CLAUDE.md`, crawler, RLS, encryption
and approval logic are built test-first, and every phase below is a separate change, reviewed before the next starts.

Decisions already made (from the M4 brief): Firecrawl per-page `scrape` for page content; Inngest for orchestration;
Supabase Postgres for storage; Clerk unchanged; default limit 10 pages; budgets enforced on the backend; real link
relationships stored; filtering and aggregation in the database; existing homepage runs preserved; backward-compatible
migrations; no new paid APIs.

---

## 1. Architecture

```
Browser (React, Clerk session)
  │  reads: PostgREST views/RPCs (RLS, security invoker)      writes: none
  │  start: POST /functions/v1/start-analysis {projectId, scope:'site'}
  ▼
Edge Function start-analysis ── create_analysis_run() (auth, role, verification, plan limits, budget) ─┐
                                                                                                        │ same transaction
                                                                     analysis_dispatch_outbox ◄─────────┘
Inngest (signed) ──► analysis-run coordinator (one per run, concurrency 1 per project)
   1. discover   robots.txt + sitemaps + seed          ── own pinned fetcher (outbound.ts), no provider cost
   2. crawl loop claim N frontier URLs → scrape each   ── Firecrawl /v2/scrape (1 request per page)
                 → extract → save page + links + page findings + usage (one RPC per page)
                 → enqueue newly discovered in-scope links
   3. verify     status of linked-but-not-crawled internal URLs (bounded) ── own fetcher, verified host only
   4. site rules duplicates, broken links, orphans, canonical/indexability conflicts (SQL over stored rows)
   5. summarize  write analysis_run_summaries; transition to succeeded / failed
Reconciler cron (existing, every 5 min): stale runs, pending outbox, expired frontier leases
```

Principles:
- **The AI proposes nothing in M4.** Every finding comes from deterministic, versioned rules over stored evidence.
- **Two fetchers, clear roles.** Firecrawl renders and extracts pages. Our own SSRF-safe client fetches robots.txt,
  sitemaps, response headers, redirect chains and link status, only on the verified host.
- **The database is the source of truth** for progress, results and aggregates. The browser never aggregates M4 data.
- **Immutable runs.** A finished run never changes; comparison reads two runs.

## 2. Database schema (new migration files only)

All tables carry `run_id, project_id, organization_id` with the composite foreign key to `analysis_runs`, `ENABLE`
and `FORCE` RLS, select-only policy for organization members, no browser writes, and service-role-only write RPCs,
the same model as M2.

### 2.1 Changes to existing tables (additive, defaults keep old rows valid)

| Table | Change |
|---|---|
| `analysis_runs` | `pages_total int null` (known after discovery), `pages_failed int default 0`, `pages_skipped int default 0`, `partial boolean default false`, `engine_version text default 'v1'`, `robots_status text null` (`found`,`not_found`,`error`), `sitemap_urls_found int null`. Stage check extended with `discovering`, `verifying_links`, `aggregating`. The transition function (§4) gains the new edges. |
| `analysis_pages` | `normalized_url text`, `url_hash bytea` (sha-256 of normalized URL), `depth smallint`, `source text` (`seed`,`sitemap`,`link`), `fetch_status text` (`fetched`,`failed`), `fetch_error_code text`, `redirect_chain jsonb` (≤10 hops), `canonical_url text`, `canonical_kind text` (`self`,`other`,`missing`,`multiple`,`invalid`), `meta_robots text`, `x_robots_tag text`, `indexability text` (`indexable`,`non_indexable`,`unknown`), `indexability_reasons text[]`, `lang text`, `hreflang jsonb`, `h1_count smallint`, `content_hash bytea`, `simhash bigint`, `structured_data_types text[]`, `inlinks_internal int` (built with default 0; since 4.5a nullable, null until calculated, see §15.5). Old rows: new columns null and shown as "not collected for this run". |
| `analysis_findings` | `scope text default 'page'` (`page`,`site`), `page_id` nullable when `scope='site'` (check constraint), `fingerprint bytea` (rule + subject; for comparison), `subject text` (e.g. the duplicated title, the broken target URL), `severity_rank smallint generated always as (…) stored`. Unique `(run_id, page_id, rule_id)` is replaced by unique `(run_id, fingerprint)`, because one page can have several broken links. Existing rows are backfilled with `fingerprint = sha256(rule_id || page url)` in the same migration. |

### 2.2 New tables

| Table | Purpose | Key columns |
|---|---|---|
| `analysis_crawl_urls` | Persistent frontier and per-URL decision log | `url`, `normalized_url`, `url_hash`, `source`, `depth`, `status` (`pending`,`leased`,`fetched`,`failed`,`skipped`), `skip_reason` (`robots`,`out_of_scope`,`limit`,`non_html`,`duplicate_redirect`), `attempts`, `lease_until`, `discovered_from_page_id`, `page_id`; unique `(run_id, url_hash)` |
| `analysis_page_links` | Link graph | `from_page_id`, `to_url`, `to_url_hash`, `is_internal`, `rel` (`nofollow`,`sponsored`,`ugc` flags), `anchor_text` (≤200 chars), `occurrences`; unique `(from_page_id, to_url_hash)`; ≤500 rows per page |
| `analysis_url_checks` | Status of link targets that were not crawled (written since 4.5b, §15.6) | `url_hash`, `url`, `http_status`, `final_url`, `method` (`head`,`get`), `attempts`, `error_code`, `checked_at`, `state`, `outcome`, `observations` (≤ 2), `requests`, `confirm_after`, `linking_pages`; unique `(run_id, url_hash)` |
| `analysis_structured_data` | What structured data a page declares | `page_id`, `format` (`json-ld`,`microdata`,`rdfa`), `types text[]`, `parse_ok boolean`, `error text`, `item_count`, `property_keys text[]` (no full payload) |
| `analysis_finding_pages` | Pages affected by a site-level finding | `finding_id`, `page_id`; primary key on both |
| `analysis_run_summaries` | Aggregates written once at completion | `run_id` PK, counts by severity, by category, pages by HTTP class, by indexability, pages with findings, broken links, duplicate groups |

No page body, markdown or HTML is stored, only derived fields, hashes and bounded excerpts (titles, headings, anchor
text), consistent with "do not log full page content" (decision of 2026-11-30: option A, no raw HTML storage).

### 2.2a Extended page intelligence (added 2026-11-30, from the M4.0 brief and spike)

Everything below is extracted deterministically from the HTML during the page step. It is stored bounded, and each
value records which observation it came from (`rendered` = Firecrawl `rawHtml`, `source` = own fetch).

| Table / columns | Content | Bounds |
|---|---|---|
| `analysis_pages` + `meta_title`, `meta_description` (from `<head>`, not Firecrawl metadata), `social jsonb` | Open Graph (`og:title/description/image/url/type/site_name/locale`) and Twitter (`card/title/description/image/site`) | strings ≤ 500 chars; URLs http(s) only |
| `analysis_pages` + `head_source jsonb` | Canonical, robots meta, hreflang and title as seen in the **source** HTML, when they differ from the rendered DOM | same bounds |
| `analysis_pages` + `content_stats jsonb` | word count, paragraph, list, table, image, form and landmark counts, external-link count, reading-order position of the first h1 | integers |
| `analysis_page_headings` | Full outline: `position`, `level` 1–6, `text`, `in_landmark` (`header`,`nav`,`main`,`aside`,`footer`,`none`), `is_question` | ≤ 200 rows per page, text ≤ 300 chars |
| `analysis_page_images` | `src`, `alt` (null = attribute missing, '' = decorative), `width`, `height`, `loading`, `in_landmark`, `is_external` | ≤ 200 rows per page |
| `analysis_page_questions` | Question-form text from headings, `<summary>`, buttons, `dt` and FAQ/QAPage JSON-LD: `source_kind`, `question`, `answer_present` (an answer element exists in the DOM), `answer_words`, `in_faq_section` | ≤ 100 rows per page, question ≤ 300 chars; answers are **not** stored, only their length |
| `analysis_page_links` (from §2.2) + `target_blank`, `in_landmark`, `is_fragment` | as before, from our parse, not Firecrawl `links` | ≤ 500 rows per page |
| `analysis_entity_observations` | Brand and entity facts **as declared** on a page: `kind` (`site_name`,`organization_name`,`logo`,`same_as`,`contact_email_domain`,`telephone_present`,`address_present`,`author`,`date_published`,`date_modified`), `value`, `source` (`og`,`json-ld`,`microdata`,`title_suffix`,`footer_copyright`) | ≤ 50 rows per page, value ≤ 300 chars; e-mail stored as domain only, telephone and address as presence only |

AEO and GEO foundational signals are computed over these stored rows and are labelled observations, not scores:
question headings and FAQ blocks with and without answers in the HTML, `FAQPage`/`HowTo`/`QAPage`/`Organization`/`Article`
types present, heading-outline gaps, answer length after question headings, entity consistency across pages (same
organization name and `sameAs` set), author and date presence, `lang`. None of them is presented as a predictor of
rankings or AI citations, and no composite score is produced.

### 2.3 Entity relationship diagram

```mermaid
erDiagram
  organizations ||--o{ projects : owns
  projects ||--o{ analysis_runs : has
  analysis_runs ||--|| analysis_dispatch_outbox : dispatches
  analysis_runs ||--o{ analysis_crawl_urls : frontier
  analysis_runs ||--o{ analysis_pages : fetched
  analysis_runs ||--o| analysis_run_summaries : summarized
  analysis_runs ||--o{ provider_usage : costs
  analysis_crawl_urls |o--o| analysis_pages : becomes
  analysis_pages ||--o{ analysis_page_links : links_out
  analysis_pages ||--o{ analysis_structured_data : declares
  analysis_runs ||--o{ analysis_url_checks : checks
  analysis_runs ||--o{ analysis_findings : produces
  analysis_pages |o--o{ analysis_findings : page_finding
  analysis_findings ||--o{ analysis_finding_pages : affects
  analysis_pages ||--o{ analysis_finding_pages : affected
```

### 2.4 Indexes

`analysis_findings (run_id, severity_rank, title, id)`, `(run_id, category, severity_rank, id)`, `(run_id, page_id)`,
`(project_id, fingerprint)`; `analysis_pages (run_id, normalized_url)`, `(run_id, http_status)`,
`(run_id, indexability)`, `(run_id, content_hash)`, `(run_id, title)`, `(run_id, meta_description)`;
`analysis_page_links (run_id, to_url_hash)`; `analysis_crawl_urls (run_id, status, depth, id)`.
`pg_trgm` GIN on `analysis_findings.title` and `analysis_pages.normalized_url` for substring search. `pg_trgm` is a
Postgres extension that ships with Supabase, so no new service or cost.

## 3. Crawl lifecycle

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> discovering : worker starts
  discovering --> fetching : frontier seeded
  fetching --> fetching : page saved / skipped / failed
  fetching --> verifying_links : frontier empty or page budget reached
  verifying_links --> aggregating
  aggregating --> saving : summary written
  saving --> completed : succeeded (partial flag if pages failed or budget hit)
  queued --> failed
  discovering --> failed : robots.txt error (fail closed), seed unreachable
  fetching --> failed : provider-wide error, budget exhausted with 0 pages, failure ratio > 50 %
  verifying_links --> failed
  aggregating --> failed
  completed --> [*]
  failed --> [*]
```

- `status` stays `queued | running | succeeded | failed`. The new stages are substates of `running`.
  `app_private.analysis_transition_allowed` stays the single place that defines legal transitions. Anything else
  raises `AT001`.
- Homepage runs keep their current path (`fetching → analysing → saving`) and their existing rows. The new stages
  apply only to `scope = 'site'`.
- Per URL: `pending → leased → fetched | failed | skipped`; an expired lease returns to `pending`; `attempts ≤ 3`.

## 4. Background jobs (Inngest)

| Function | Trigger | Settings |
|---|---|---|
| `analysis-run` (coordinator, extended) | `analysis/run.requested` | concurrency `{key: projectId, limit: 1}`; idempotency on runId; retries 3 per step; timeouts start 30 m, finish scaled to the page limit (10 pages ≈ 2–3 min expected; cap 2 h) |
| `analysis-reconciler` (existing) | cron `*/5 * * * *` | also releases expired frontier leases; stale threshold measured from `heartbeat_at`, which every page save updates |

Step design (each `step.run` is checkpointed, so a retry never repeats a finished page or a paid request):
`discover` → loop `claim-batch-{n}` (5 URLs, `for update skip locked`) → `page-{url_hash}` (scrape, extract, save
in one RPC) → `step.sleep` for `Crawl-delay` (durable, uses no compute) → `verify-links` → `site-rules` →
`summarize` → `complete`. With 10 pages that is about 25 steps.

Inngest limits (read from inngest.com/docs/usage-limits/inngest and inngest.com/pricing on 2026-11-30):

| Limit | Value | Effect on M4 |
|---|---|---|
| Steps per function run | 1,000 (no documented setting to raise it) | One step per page plus a sleep per page means about 2 steps per page, so one coordinator run handles about 450 pages. The 500-page plan maximum needs fan-out (one child run per batch) before limits rise above about 400. Below that, a single run. |
| Data returned by one step | 4 MiB | Page steps return only ids and counts, never page content |
| Run state (events + all step data) | 32 MiB | Same: step returns stay small (≤ 1 KB per page) |
| Event size | 256 KiB on Free | Events carry ids only |
| Step timeout | up to 2 h, capped by the host's shorter timeout | Edge Function wall clock is the binding limit; page step ≤ 60 s (§9) |
| Run length incl. sleeps | 30 days on Free | Not binding |
| Concurrent steps | 5 on Free (account-wide) | Matches one-at-a-time crawling per project |
| Executions | 50,000 per month on Free; one run plus each step counts; execution **pauses** at the quota | A 10-page run uses about 26 executions, so about 1,900 site runs per month across all organizations. The worker already reports a stalled run through the reconciler. |
| Retry range, event-id dedupe window | Not stated on those pages | Keep `retries: 3` (works today); the dedupe window is not relied on, because idempotency comes from the run id and `url_hash` uniqueness in Postgres |

Politeness: one request at a time per domain, at least `max(Crawl-delay, 1 s)` between requests (our own fetches
and Firecrawl scrapes count together). The `User-Agent` for our own fetcher identifies Asimply; Firecrawl uses its
own agent, and robots rules are evaluated for both `*` and our token.

## 5. Firecrawl capability matrix

Status after the phase 4.0 spike (2026-11-30). "Measured" means seen in the three spike responses; "Documented"
means only Firecrawl's docs say so.

| Need | Firecrawl `/v2/scrape` | Status | M4 source |
|---|---|---|---|
| Rendered DOM | `formats: rawHtml` | **Measured.** This is the DOM after JavaScript ran, not the server source. Firecrawl **inlines iframe documents** into it: the homepage's Instagram embed added a second `<title>`, two `bingbot` metas and a third-party icon `<link>`. `onlyMainContent` does not filter it. | Firecrawl; extractor reads `<head>` signals from the **first** `<head>` only and ignores nested documents |
| Server source HTML | Not returned | **Measured:** `rawHtml` differs from a direct fetch (script tags 7 vs 4 on the homepage) | Own fetcher `GET` on the verified host (already needed for headers). Head signals from both are stored as separate observations. |
| Main content (markdown) | `formats: markdown`, `onlyMainContent: true` | **Measured.** Includes decorative text (e.g. "▶ orbit-app.mov") | Firecrawl, for word count and content fingerprints only |
| Links | `formats: links` | **Measured: limited.** URLs only, de-duplicated, fragments dropped, and **scoped by `onlyMainContent`**: `/services` and `/work` returned 0 links though their nav and footer have 10 anchors each | **Not used.** Link graph, anchor text, `rel`, `target` and position (nav/main/footer) come from `rawHtml` |
| Images | `formats: images` | **Measured: limited.** URLs only (no alt, size or loading), main content only, and includes images from inlined iframes (an `cdninstagram.com` icon) | **Not used.** `<img>` attributes from `rawHtml` |
| Title, meta description | `metadata.title`, `metadata.description` | **Measured.** Values are correct, but `metadata` merges every `<meta>` in the whole rendered document, including inlined iframes (`bingbot` came from Instagram), and turns repeated names into arrays | Read from our own `<head>` parse. `metadata` is not used for SEO fields. |
| Open Graph / Twitter | `metadata["og:*"]`, `ogTitle`, `twitter:*` | Measured (same merging caveat) | Own `<head>` parse |
| Language | `metadata.language`, `<html lang>` | Measured (`en`) | Own parse of `<html lang>` |
| HTTP status, final URL | `metadata.statusCode`, `metadata.url`, `metadata.sourceURL` | Measured | Firecrawl |
| Content type | `metadata.contentType` | Measured | Firecrawl (non-HTML is skipped) |
| Credits per request | `metadata.creditsUsed` | **Measured: 1 per request** with `markdown + links + rawHtml + html + images`. Not in the documented response schema; existing `reportedCredits` reads it. | Firecrawl; stays NULL when absent |
| Response headers (`X-Robots-Tag`, `Link`) | Not returned (HTTP response carried only Firecrawl's own headers) | **Measured: not available** | Own fetcher |
| Redirect chain | `sourceURL` and `url` only | Documented and measured | Own fetcher (manual redirects, capped, re-validated) |
| Collapsed / interactive content | Only what is in the DOM at capture time | **Measured:** of 5 FAQ items on the homepage, only the first answer is in the DOM (the others render on click). Same in the server source. | Questions extracted; missing answers recorded as "not present in HTML", never guessed. Firecrawl `actions` (clicks) not used. |
| robots.txt, sitemaps | Not needed from Firecrawl | n/a | Own fetcher. The validation site has robots.txt (allow all) and **no sitemap.xml (404)**, so discovery there is by links. |
| `map` / `crawl` endpoints | Available | **Not used**: scope and budget decisions stay on our side | n/a |
| `json`, `question`, `highlights`, `summary` | `json`/`question`/`highlights` +4 credits each (billing page); `summary` LLM-based | **Not used** (paid and/or non-deterministic) | n/a |
| Page speed / Core Web Vitals | Not provided | Not available | Out of scope (would need a new API, needs approval) |

### 5.1 Spike record (phase 4.0)

Three requests, sequential, no retries, `maxAge: 0`, `onlyMainContent: true`, `timeout: 30000`,
`formats: ['markdown','links','rawHtml','html','images']`. Raw responses were kept outside the repository and are
not stored.

| # | URL | HTTP | Credits | Response | rawHtml | html | markdown | Time |
|---|---|---|---|---|---|---|---|---|
| 1 | `/` | 200 | 1 | 93.8 KB | 46.7 KB | 38.9 KB | 3.3 KB | 3.4 s |
| 2 | `/services` | 200 | 1 | 16.1 KB | 9.4 KB | 4.4 KB | 0.5 KB | 2.3 s |
| 3 | `/work` | 200 | 1 | 14.4 KB | 8.8 KB | 3.7 KB | 0.3 KB | 2.4 s |

Total: 3 credits. Extra formats did not change credits. Production requests use `formats: ['markdown','rawHtml']`
(the `html` and `images` formats add size and nothing we use; `links` is replaced by our parse). With `rawHtml`, a
response is about 2× the page size, so the existing 2 MB response cap allows pages of about 1 MB HTML. Pages above
the cap fail with `FIRECRAWL_INVALID_RESPONSE` and are recorded as `fetch_failed`, not truncated.

What the validation site actually contains (from the responses, used as test expectations in §14):
- No `<link rel="canonical">`, no robots meta, no `hreflang`, no JSON-LD or microdata on any of the three pages.
  These extractor paths therefore need HTML fixtures and the §14 validation site; this site cannot prove them.
- `twitter:card = summary_large_image` and `og:title`/`og:description` present; **no `og:image`, `twitter:image` or
  `og:url`** on any page.
- Heading outline: `/` has h1 → h2 → h3 ×3 → h2 ×3; `/services` h1 → h2 ×3; `/work` h1 only.
- Home has an "frequently asked questions" h2 with 5 question-form button labels and no `FAQPage` markup.
- One `<img>` on `/` (`alt=""`, width and height set, `loading="lazy"`); none on the others.
- One external link (Instagram, `rel="noreferrer"`, `target="_blank"`); a same-page link `/#instagram`.
- Two `asimply-site-verification` metas on every page (from our own verification flow).

## 6. Tools and dependencies

| Item | Why | Cost | Approval |
|---|---|---|---|
| HTML parser for Deno (e.g. `linkedom` or `deno-dom`, MIT) | Parse `rawHtml` for canonical, robots meta, hreflang, JSON-LD, headings, link rel and anchors. Regex parsing of HTML is not reliable. | Free | **Needed** |
| XML parser with entity expansion disabled (e.g. `fast-xml-parser`, MIT) | Sitemaps and sitemap indexes | Free | **Needed** |
| robots.txt matcher | Our own RFC 9309 implementation (about 150 lines) with the published test vectors, so the safety-critical code stays reviewable. Alternative: `robots-parser` (MIT). | Free | Choose one |
| `pg_trgm` | Indexed substring search | Free (bundled with Postgres) | Recommended |
| SimHash, URL normalizer, gzip limits | Own code, Web Crypto and `DecompressionStream` built in | Free | None |

No new paid services. Firecrawl usage grows only with pages crawled (§9).

## 7. API contracts

Writes stay server-only. Reads use RLS-protected RPCs with `security invoker`, so RLS applies to the caller, and
every RPC also filters by `project_id`.

```
POST /functions/v1/start-analysis
  body  { projectId: uuid, scope?: 'homepage' | 'site' }          // page limit is decided on the server
  200   { runId: uuid, created: boolean, pageLimit: number }
  4xx   INSUFFICIENT_PROJECT_PERMISSION | NOT_VERIFIED | BUSINESS_CONTEXT_REQUIRED
        | DAILY_LIMIT | FETCH_BUDGET_EXHAUSTED | INVALID_SCOPE

rpc audit_findings(p_project_id, p_run_id, p_filters jsonb, p_sort text, p_cursor text, p_limit int ≤ 100)
  p_filters { q?: string ≤ 200, severity?: [...], category?: [...], scope?: 'page'|'site', page_id?: uuid }
  → { items: Finding[], next_cursor: text | null, total: int }       // keyset on (severity_rank,title,id)

rpc audit_pages(p_project_id, p_run_id, p_filters, p_sort, p_cursor, p_limit ≤ 100)
  p_filters { q?, http_class?: '2xx'|'3xx'|'4xx'|'5xx'|'failed', indexability?, has_findings?: bool, depth_max? }
rpc audit_run_summary(p_project_id, p_run_id) → Summary (from analysis_run_summaries)
rpc audit_page_links(p_project_id, p_page_id, p_direction 'out'|'in', p_cursor, p_limit) → Link[]
rpc audit_compare_runs(p_project_id, p_base_run_id, p_target_run_id, p_change 'new'|'resolved'|'persisting', p_cursor)

Inngest events (stable IDs; Inngest dedupes repeats for 24 h)
  analysis/run.requested   { runId, projectId, organizationId }     id: analysis-run-<runId>   (unchanged)
```

All inputs are validated with zod at the Edge Function and the client, and constrained again in SQL (enums,
lengths, uuid types). Cursors are opaque base64 JSON, re-validated on the server.

## 8. Technical SEO rule catalog (engine v2)

Every rule has an ID, version, severity, category, evidence keys and fixed recommendation text. Findings appear
only when the evidence was actually collected; "not collected" is never reported as "missing".

| Rule | Scope | Severity | Evidence |
|---|---|---|---|
| `availability.http_error` (v1, kept) | page | critical | status |
| `availability.fetch_failed` | page | high | provider/own error code |
| `availability.redirect_chain` (> 2 hops) / `.redirect_loop` | page | medium / high | chain |
| `metadata.title.missing/long/short` (v1) | page | medium/low | title, length |
| `metadata.title.duplicate` | site | medium | title, affected pages |
| `metadata.description.missing/long/short` (v1, fixed to real meta tag → v2) | page | low | description, length |
| `metadata.description.duplicate` | site | low | description, affected pages |
| `headings.h1.missing` / `.multiple` (from DOM, v2) | page | medium / low | h1_count |
| `headings.level_skipped` (v2 from DOM) | page | low | from, to, heading |
| `indexability.noindex_in_sitemap` | page | high | meta robots / X-Robots-Tag, sitemap source |
| `indexability.blocked_by_robots_but_linked` | site | medium | robots rule, linking pages |
| `canonical.missing` / `.multiple` / `.invalid` / `.points_to_non_200` / `.points_elsewhere` | page | low–high | canonical, target status |
| `links.internal.broken` (confirmed) | site | high | target URL, status twice, linking pages |
| `links.internal.redirected` | site | low | target, final URL |
| `links.internal.none` (v1) / `links.orphan_in_sitemap` | page / site | medium | inlinks = 0 |
| `content.thin` (v1) | page | low | word_count |
| `content.duplicate` (identical `content_hash`) / `.near_duplicate` (SimHash Hamming ≤ 3) | site | medium / low | group, distance |
| `structured_data.parse_error` | page | medium | format, error |
| `international.hreflang_invalid` / `.missing_return_link` | site | low | pairs |

**Confirmed broken** means two observations at least 30 s apart both returned 404/410 (decision of the M4.5b review:
a DNS failure is no longer enough, it is `temporarily_unreachable`). 401/403, 429, a 5xx response or a timeout is
never "broken"; 5xx and timeouts are reported as "unreachable during this crawl" (§15.6).

Wording rules: indexability rules say "technical signals indicate…" and never "Google has (not) indexed". No rule
claims structured data earns rich results or AI citations, and there is no overall "SEO score".

## 9. Crawl budget and cost model

| Budget | Default | Enforced where |
|---|---|---|
| Pages per run | 10 (site scope), plan maximum ≤ 500 (existing check) | `create_analysis_run` sets `page_limit`; worker stops claiming at the limit |
| Firecrawl requests per org per 30 days | 300 (existing) | `create_analysis_run` (pre-check: remaining ≥ 1) **and** before each page in the worker |
| Site runs per org per day | 20 runs total (existing); add `max_site_runs_per_day` default 5 | `create_analysis_run` |
| Own-fetcher requests per run | robots 1 + sitemaps ≤ 10 files + link checks ≤ 200 + header checks = pages | worker counters stored on the run |
| Sizes and time | sitemap ≤ 10 MB uncompressed, ≤ 50 000 URLs read; HTML ≤ 5 MB; page step ≤ 60 s | fetchers |
| Depth | ≤ 5 link hops from seed | frontier |

Cost: about one Firecrawl request per crawled page, at the credits Firecrawl reports (1 per scrape in M2; the spike
confirms the cost with `rawHtml`). A default site run uses about 10 requests, so the current 300/30-day limit allows
about 30 default site runs per organization per month. Dollar cost depends on the Firecrawl plan and is not
estimated here. A run that hits the budget mid-crawl finishes as succeeded with `partial = true` and says why.

## 10. Security architecture

- **Scope:** only the verified host or its `www.` twin, http/https, default ports, no credentials in URLs. Every
  discovered URL, redirect hop and Firecrawl-returned URL is re-checked before it is stored or fetched.
- **SSRF (own fetcher):** existing `outbound.ts` (resolve DNS, block private, loopback, link-local and reserved IPv4
  and IPv6 ranges incl. 169.254.169.254, connect to the pinned IP, manual redirects with a cap and re-validation)
  for robots, sitemaps, headers and link checks. URLs sent to Firecrawl pass the same DNS check first, so a verified
  domain re-pointed to a private address is refused.
- **Parsers:** XML without DTD or entity expansion; gzip decompression with a byte cap; HTML parsed as data, never
  executed; JSON-LD parsed with `JSON.parse` and size limits.
- **robots.txt:** fetched first. 404 means no restrictions; 5xx, timeout or invalid response stops the crawl (fail
  closed). Disallowed URLs are recorded as `skipped: robots`.
- **Tenancy:** composite foreign keys, RLS on every new table, select-only grants, write RPCs for the service role only, a
  pgTAP test per table proving cross-organization read and write are refused.
- **Read boundaries (M4.6.1, ADR 0005):** browser roles have no table-level `SELECT` on analysis tables or
  `projects`; they read explicit column allowlists that contain masked display columns and derived keys, never
  original URLs, evidence, link targets, lease tokens, robots files, provider rows or verification tokens. Read
  RPCs are `security invoker` under RLS; no `security definer` reads. New objects created by the migration role
  are private until a migration grants them; a pgTAP inventory pins every browser privilege.
- **Validation:** zod on Firecrawl responses, parsed HTML fields, RPC inputs and client inputs. Stored strings are
  length-capped; the UI renders only http(s) URLs as links (existing `PageUrl`).
- **Secrets:** Firecrawl key stays in Edge Function secrets; logs carry run and URL hashes, never page content.
- **No automated changes.** M4 reads only; nothing is written to the customer's site.

## 11. UI and UX changes

- **Start:** "Analyse website (up to N pages)" for editors and above; shows the remaining budget from server data.
- **Live progress:** stage plus "x of y pages" from `pages_done` / `pages_total`, failed and skipped counts, all from
  stored rows, polled as today.
- **Audit Overview:** summary from `analysis_run_summaries`: pages by status class, indexability signals (labelled
  "technical signals, not Google index status"), severity and category counts, partial-crawl notice.
- **Issues:** server-side search, filters, sort and cursor pagination; site-level findings list the affected pages.
- **Pages:** server-paginated table and cards (status, indexability, canonical, depth, inlinks, findings), filters.
- **Page detail:** canonical, robots directives, redirect chain, hreflang, structured data types, inlinks and outlinks
  with pagination; columns not collected for older runs say so.
- **Links (new tab):** broken and redirected internal links with their source pages.
- **History:** comparison of two succeeded runs: new, resolved and persisting findings, and page count changes.
- Removes the 1000/500 client caps and the truncation notice for site runs; homepage runs keep working.
- Same states everywhere: loading, empty, error, not-configured and populated; keyboard and screen-reader support
  as in M3.

## 12. Performance and scalability

- Keyset pagination on indexed columns; page size ≤ 100; `count` only where an index-only count is cheap, otherwise
  the total comes from the summary.
- Aggregates are written once at completion; runs are immutable, so the summary is cached for the session (as M3).
- Site rules are SQL `GROUP BY` over indexed columns inside one service-role RPC per rule family.
- One RPC per page saves page, links (bulk insert), structured data, page findings and usage in one transaction.
- RLS policies use the indexed `organization_id`; the membership lookup is wrapped in `(select …)` as in M2.
- Growth path past 500 pages (not in M4): batch fan-out functions, partitioning of links by run, a retention policy.

## 13. Automated testing

| Layer | Tests (failing first for crawler, RLS and budgets) |
|---|---|
| Unit | URL normalizer (RFC 3986 cases, tracking params, trailing slash, IDN); robots matcher (RFC 9309 vectors); sitemap parser (index, gzip, entity attack, size cap); HTML extractor (canonical variants, robots meta, hreflang, JSON-LD errors, headings in nav); SimHash; every rule positive, negative and not-collected; budget arithmetic |
| Worker integration | Fake Firecrawl + fake fetcher: discovery, frontier, depth, limit, partial failure, retries that never double-charge, provider-wide error stop, idempotent replays, lease expiry |
| SSRF | Private, mapped and IPv6 addresses, DNS rebinding, redirect to another host, oversized responses |
| Database (pgTAP) | RLS per new table (cross-org read and write refused), transition function (legal and illegal edges), budget enforcement in `create_analysis_run`, fingerprint uniqueness, migration keeps M2/M3 rows readable |
| UI | Model and RPC adapters; states; URL state |
| E2E (signed in, read-only) | Fixtures for site runs (route interception as in M3) plus real-data checks on the validation site |

## 14. Controlled real-website validation

**Scheduled for phase 4.9** (decision 2026-12-01): phases 4.5–4.8 use zero Firecrawl credits and are validated with
fixtures, fake fetchers and the recorded M4.0 responses. Building and crawling the validation site below, with its
pre-approved credit budget, happens in 4.9.

**Outcome (2026-12-05, §15.11):** item 4 was done on the team site (4 pages; it has no more), item 5 by reading
the stored rows against the live HTML. Items 1–3 were not done: publishing the validation site needs a new hosted
site and approval. It stays in the release backlog.

1. **Validation site you own** (for example a second Netlify site), verified through the normal flow, with about
   12 static pages deliberately containing: missing and duplicate titles, duplicate descriptions, a `noindex` page
   listed in the sitemap, a canonical to another page, a broken internal link, a redirect chain, an orphan sitemap
   URL, invalid JSON-LD, a page disallowed in robots.txt, and one clean page. The pages and their real responses
   are the test data, so the findings are real, not inserted.
2. Expected findings written down **before** the first run; compared after.
3. Budget: at most 5 site runs × 10 pages = 50 Firecrawl requests, approved in advance.
4. One run on mafazstudios.netlify.app (10 pages) to confirm behaviour on a real production site.
5. Read-only consistency SQL after each run: pages, findings, usage rows and summary counts agree.

## 15. Implementation phases (each reviewed and approved separately)

| Phase | Content | Exit |
|---|---|---|
| 4.0 | Spike: 3 Firecrawl scrapes with `rawHtml`; confirm Inngest step limits | **Done 2026-11-30**: §4 limits and §5 matrix updated with facts (3 credits used) |
| 4.1 | Migrations, RLS, pgTAP, RPC skeletons; backfill fingerprints | **Done 2026-11-30** (see §15.1) |
| 4.2 | Normalizer, robots, sitemaps, scope checks (tests first) | **Done 2026-11-30** (see §15.2) |
| 4.3 | Coordinator, frontier, budgets, usage, progress, partial failure, reconciler | **Done 2026-12-01** (see §15.3) |
| 4.4 | HTML extraction, link graph, structured data, fingerprints | **Done 2026-12-01** (see §15.4) |
| 4.5 | Rules v2 and site rules, summary (4.5a page rules and inlinks, 4.5b link verification, 4.5c site rules and summary) | Rule tests; local integration with recorded responses, zero Firecrawl credits (validation-site crawl moved to 4.9, decision 2026-12-01). **4.5a done 2026-12-01** (see §15.5); **4.5b built 2026-12-03** (see §15.6); **4.5c built 2026-12-03, follow-up awaiting review** (see §15.7) |
| 4.9 gate | Parser CPU and memory in the Deno Edge runtime with rendered and source HTML processed together | Measured in the **local** Edge runtime 2026-12-05 (§15.11); hosted measurement remains a release gate |
| 4.6 | Read RPCs and `auditApi` switch (homepage runs unchanged); comparison and link-target RPCs (screens in 4.7/4.8) | **Built 2026-12-03, awaiting review** (see §15.8) |
| 4.7 | UI: progress, overview, issues, pages, page detail, links | UI + E2E (3 viewports) |
| 4.8 | Historical comparison screens (the `audit_compare` contract exists since 4.6) | RPC + UI tests |
| 4.9 | Real-site validation (§14), release gate | **Done locally 2026-12-05** (see §15.11): M4 implementation complete for local development; not production-ready |

### 15.1 Phase 4.1 as built

Migrations `20261130120000_site_crawl_schema.sql` and `20261130120100_site_crawl_functions.sql`. Differences
from the plan above, decided while building:

- **Budget reservations** (`crawl_budget_reservations`). Every run (homepage too) reserves its page limit at
  creation, under a lock on the organization row, so two concurrent starts cannot both spend the same budget.
  Remaining budget = limit − 30-day usage − (reserved − recorded usage) of active runs. A site run's page limit is
  capped by what remains. `claim_crawl_urls` hands out URLs only while `requests_issued < reserved`, so retries
  draw on the same reservation. A trigger releases the reservation whenever a run finishes, by any path.
- **Crawl configuration** (`analysis_crawl_configs`): max pages, depth 5, crawl delay ≥ 1 s, link-check limit,
  sitemap-file limit and a frontier cap (5,000 URLs) are stored per run.
- **Frontier order** is `(depth, seq)`, where `seq` is an insertion counter, so claims are deterministic.
- **The seed URL** is the project's normalized URL with `/` added to a bare origin, and `url_hash =
  sha256(utf8(normalized_url))`. The 4.2 normalizer must produce the same string for the same URL (tested there).
- **Fingerprints** are filled by a trigger when the writer gives none, so the M2 writer is unchanged; existing
  findings were backfilled. `(run_id, page_id, rule_id)` uniqueness became `(run_id, fingerprint)`.
- **Signal provenance**: `signal_status` maps each signal family to `collected`, `truncated` (collected, but capped
  before every item was stored; added in M4.4), `unavailable` or `not_checked`; a family missing from the map was not part of that run's engine. Source-HTML head values live in `head_source`,
  with the differing fields in `head_source_differs`.
- **Inngest**: `save_crawled_page` writes the page and all its evidence in one transaction and returns only the
  page id, so durable steps never carry HTML or provider responses.
- Not yet written by any code: `analysis_url_checks`, `analysis_finding_pages`, `analysis_run_summaries` (writers
  arrive with their logic in 4.3 and 4.5). Read RPCs and `pg_trgm` search indexes arrive in 4.6.

### 15.2 Phase 4.2 as built

Modules in `supabase/functions/_shared/crawl/` (no database change, no Firecrawl request):

- `url-normalize.ts`: WHATWG parsing (IDN to punycode, dot segments, default ports), fragments removed,
  percent-escapes uppercased and unreserved ones decoded, `utm_*`, `gclid`, `fbclid` and `msclkid` removed with
  all other parameters kept in order, repeats and encoding. Trailing slashes and a trailing host dot are kept.
  `seedUrl()` and `urlHash()` reproduce the database seed and hash exactly (tested against values computed by
  Postgres).
- `scope.ts`: verified host and its `www.` twin, http/https, default ports, no credentials, no IP literals.
  Obvious file extensions are classified `non_html` so they never spend page budget.
- `robots.ts`: **robots-parser 3.1.2** (MIT, no dependencies, no install scripts; source reviewed). It provides
  RFC 9309 grouping and merging, longest match with Allow on ties, `*`/`$` in linear time and percent-encoding
  normalization. The wrapper strips a BOM (the library would lose the first line), fails closed for URLs of
  another origin (the library returns `undefined`), requires both the `AsimplyBot` group and the `*` group to
  allow (Firecrawl fetches pages with its own agent), uses the stricter crawl delay of the two with a 1 s floor,
  and flags delays above 60 s instead of shortening them. 404/410 means no restrictions; every other outcome
  (401, 403, 429, 5xx, timeout, files over 500 KiB, unsafe redirects) blocks the origin. One fetch per origin,
  at most four origins per run.
- `sitemap-xml.ts`: **fast-xml-parser 5.12.1** (MIT; 6 small MIT dependencies, no install scripts) with
  `processEntities` and `htmlEntities` off. Any `<!DOCTYPE` or `<!ENTITY` is refused before parsing, nesting
  deeper than 16 levels is refused, gzip is detected by magic bytes and decompressed with a 10 MB cap (the
  download is capped at 10 MB separately), and only the five XML escapes and numeric references are decoded.
- `sitemap-discovery.ts`: robots.txt sitemap lines (or `/sitemap.xml`), breadth first through indexes; every
  sitemap URL gets one report entry (`fetched`, `failed` with a code, or `skipped`: duplicate, out of scope,
  blocked, depth limit, file limit, URL limit). Limits: 10 files, index depth 2, 50,000 URLs.
- `discovery.ts`: one status per discovered URL (`eligible`, `blocked`, `duplicate`, `out_of_scope`, `invalid`,
  `non_html`) and the exact entry shape `enqueue_crawl_urls` accepts.
- `outbound.ts`: `fetchVerified` returns any status with headers and the redirect chain; options for size,
  redirect cap, user agent and a `validateUrl` hook that runs on the first URL and every redirect target before
  DNS. One unsafe-address definition is now shared with `public-website-url.ts`, and a name that resolves to any
  non-public address is refused (previously the public ones were used). This also applies to site verification.
- Deno resolution: the modules import `robots-parser` and `fast-xml-parser` by bare name (Node tests resolve the
  exact-version devDependencies); the worker function's `deno.json` maps both to the same pinned `npm:` versions
  in 4.3.

### 15.3 Phase 4.3 as built

Migration `20261201090000_site_crawl_coordinator.sql`; coordinator in `supabase/functions/_shared/crawl/`
(`site-worker.ts`, `discover-step.ts`, `page-step.ts`, `limits.ts`, `provider.ts`, `site-store.ts`,
`site-supabase-store.ts`); wired in `supabase/functions/inngest/functions.ts`. Site runs cannot be started by
the API or UI yet: `start-analysis` still creates homepage runs only.

- **Flow** (one Inngest run): `start` → `discover` → (`delay-n` durable sleep, `page-n`)* → `close` → `summarize`
  → `finish`. Steps return a few fields only (tested: ≤ 1 KB, no page body or provider response).
- **Seed canonicalization**: `app_private.crawl_seed_url()` applies the same percent-encoding normalization as the
  TypeScript normalizer; a shared corpus is asserted in both pgTAP and unit tests. Discovery still fails a run
  with `SEED_NORMALIZATION_MISMATCH` if the stored seed is not in the crawler's form.
- **robots.txt**: fetched once per origin and stored per run (`analysis_crawl_robots`), so every step applies the
  same rules. A URL is crawled only if `AsimplyBot`, `FirecrawlAgent` (Firecrawl's documented token) and `*` all
  allow it. Firecrawl's docs state robots handling only for `/crawl`; whether `/scrape` checks robots.txt is
  not documented, so we enforce it ourselves before every request.
- **Before every provider request**: scope, robots and a fresh DNS check (all addresses public). Firecrawl then
  resolves and connects from its own network; that connection cannot be pinned by Asimply.
- **Claims** are idempotent per lease key (`<inngest run id>:page-<n>`): a retried step processes the same URL and
  draws no extra budget; two worker instances never fetch the same URL.
- **Usage**: an intent row (`pending`) is written before each request and settled after it with `outcome`
  (`succeeded`/`failed`/`unknown`) and `credits_basis` (`reported` by Firecrawl, `estimated` from its billing
  rule, `unknown`). **Crash window**: if the worker dies after Firecrawl received a request but before the result
  is stored, the retried step sends a new request; the earlier intent becomes `unknown` and still counts against
  the budget. Exactly-once billing at the provider cannot be guaranteed.
- **Failures**: provider-wide (invalid key, forbidden, credits exhausted) stop the crawl at once; transient
  (rate limit with `Retry-After` back-off up to 60 s, 5xx, timeouts) retry the URL, and 5 in a row stop the crawl;
  page-specific (`FIRECRAWL_SCRAPE_FAILED`) retry up to 3 attempts. The run fails for too many page failures only
  after at least 5 pages completed and more than half failed; with 0 pages fetched it fails with the provider's
  code or `NO_PAGES_FETCHED`; otherwise it succeeds, `partial` when anything was left out.
- **Limits**: the planned limit is the smallest of the run's page limit (≤ 300 ceiling, enforced in SQL too), step
  capacity (1,000 steps − 36 reserved, 2 steps per attempt) and time capacity (2 h − 10 min reserve, at typical page
  time). Before each attempt the worker checks worst-case step and time costs and stops with `step_limit` or
  `time_limit` (remaining URLs skipped with that reason). The reconciler ends any run active 135 min after start
  (`RUN_TIME_LIMIT`), so a run cannot stay active or keep its reservation past the Inngest timeout.
- **Ending a run by any path** (success, failure, cancellation, reconciler) releases the reservation, closes leased
  URLs as `RUN_ENDED` and marks unsettled requests `unknown`; a late provider answer can still settle them.
- **Cancellation**: `cancel_analysis_run` (owner, admin, editor) ends the run as `RUN_CANCELLED`; the worker stops at
  its next database call. No API endpoint yet.
- **Extraction** in 4.3 records fetch facts only (status, final URL, word count) and marks every HTML signal
  `not_checked`. Redirects to another site fail the URL; redirects within scope record the target as
  `duplicate_redirect`.
- **Deno**: Deno 2.9.8 type-checks all Edge Functions; `inngest/deno.json` pins `robots-parser@3.1.2` and
  `fast-xml-parser@5.12.1`. Local integration (Inngest Dev Server + `supabase functions serve`, fake Firecrawl
  replaying the spike response) ran success, provider-failure and cancellation scenarios against the real
  robots.txt of the validation site.

### 15.4 Phase 4.4 as built

Commits `0e887f0` (extraction), `e712dbe` (stabilization) and the M4.4 hardening commit (follow-up review). Migration
`20261202090000_page_signal_truncation.sql` adds the `truncated` signal status. Modules in
`supabase/functions/_shared/crawl/html/` (parse5 8.1.1): `document.ts`, `head.ts`, `headings.ts`, `links.ts`,
`images.ts`, `questions.ts`, `structured-data.ts`, `entities.ts`, `content.ts`, `extract.ts`; plus `source.ts`
(own fetch of the page), `indexability.ts` and `page-builder.ts`. Extractor version `html-v2` is stored in
`content_stats.extractor_version`; fingerprints of different versions must not be compared.

- **Two observations per page.** `rendered` = Firecrawl `rawHtml`; `source` = our pinned fetch of the same URL
  (status, redirect chain, `X-Robots-Tag`, `Link`, HTML). Source HTML is decoded (`charset.ts`) by BOM, then the
  `Content-Type` charset, then the WHATWG prescan of the first 1,024 bytes (comments and other tags skipped; `<meta
  charset>` or `http-equiv` + `content` pragma only; unknown labels skipped; UTF-16 → UTF-8, `x-user-defined` →
  windows-1252), then UTF-8. Not implemented: re-decoding after a later `<meta>`, and guessing undeclared legacy
  encodings. Source head values are stored in
  `head_source`; `head_source_differs` lists title, description, canonical, robots, lang, hreflang and
  structured-data differences. The source request and the provider request are spaced by the crawl delay inside
  the step; delays over the inline maximum leave the source `not_checked`.
- **Isolation of embedded documents.** Head signals come only from the document's own `<head>`; `<html>`/`<body>`
  attributes only from their own start tags; Firecrawl-inlined frames (`data-original-tag="iframe"|"frame"`) are
  skipped everywhere and counted (`embedded_documents_excluded`).
- **Links** from `<a href>`/`<area href>`, resolved against `<base href>`, one row per normalized target with
  occurrences. A target is `is_fragment` only when every reference is a same-page `#…` link; otherwise the first
  real link supplies anchor text, `rel`, `target` and landmark. Internal links feed the frontier through
  `classifyDiscovered` (scope, robots, dedupe), at most 500 per page.
- **Canonicals** from `<link rel=canonical>` and the `Link` header, both validated with the URL normalizer
  (http(s), no credentials, ≤ 2,048 characters); invalid ones are counted and make `canonical_kind = invalid`
  when nothing valid remains.
- **Main content** (word count, `content_hash` = SHA-256 of normalized words, 64-bit SimHash over word
  3-shingles, paragraph/list/table/form/image counts): the first eligible `<main>`/`role=main` with words,
  otherwise `<body>`. A main is eligible when neither it nor an ancestor is hidden and no ancestor is excluded
  chrome. Excluded inside the region: script, style, template, noscript, inlined frames, hidden elements, nav,
  aside, navigation/complementary/banner/contentinfo roles, page-level header and footer (kept inside article,
  aside, main, nav or section), select/datalist, svg, canvas, iframe, object, embed. Landmark counts stay
  page-wide.
- **Static visibility policy** (markup only; CSS and scripts are not evaluated): the `hidden` attribute hides,
  except `hidden="until-found"` (revealed by find-in-page). `aria-hidden` is not a visibility signal and is kept.
  Applies to content text, fingerprints and statistics; questions record answers present in the DOM, hidden or not.
- **Content provenance**: text is read up to 1,000,000 characters. Beyond that, `truncation.content` is set, the
  content signal is `truncated`, `word_count` is a lower bound and `content_hash`/`simhash` are null. Fingerprints
  are also null when the document was cut at the depth limit. A null fingerprint is never a duplicate candidate.
- **Questions**: headings, `details>summary`, `dt`, question buttons, FAQPage/QAPage JSON-LD. A button wrapped by a
  heading with the same question is counted once, as the heading, and its `aria-controls` answer is used when the
  target exists (explicit association beats sibling position). Answer text is never stored: `answer_words` counts
  at most 20,000 characters; `content_stats.answer_words_capped` lists the positions where that cap made it a
  lower bound.
- **Entities** are declarations (`og`, `json-ld`, `footer_copyright`), never verified facts; e-mail as domain only,
  telephone and address as presence only.
- **Bounds and truncation.** Input ≤ 2,000,000 characters (else `too_large`). The parser may create at most
  200,000 nodes (counted in the parse5 tree adapter, `tree-adapter.ts`); beyond that the parse is abandoned and
  the document refused as `too_complex` (rendered: `content_stats.rendered_html`, source: `head_source.html`;
  every HTML family `unavailable`). Elements nested deeper than 256 levels are cut after parsing; that sets
  `truncation.nodes` and marks every family `truncated`. Per-family caps (links 500, images 200, headings 200, questions 100, structured data 50,
  entities 50) keep the found total in `content_stats.truncation`.
- **Linear work.** One detection pass; answers and FAQ context are measured only for stored questions; ids are
  indexed once for `aria-controls`; ancestor lookups (FAQ sections, nested Microdata/RDFa, copyright holders)
  are memoized. `tests/crawl-html-complexity.test.ts` asserts linear growth by counting visited nodes (10x input
  gives 9.7–9.9x work) and by a relative time ratio (best of three, no absolute threshold).

Benchmark (Node 26, this laptop, fresh process per case, median of three; before = `0e887f0`):

| Document | Before | After | Peak RSS before → after |
|---|---|---|---|
| 20,000 sibling question headings (0.76 MB) | 31,073 ms (17 s in an earlier run) | 458 ms | 226 → 181 MB |
| 20,000 buttons with unresolved `aria-controls` (0.84 MB) | 22,765 ms | 320 ms | 153 → 156 MB |
| Recorded homepage fixture (11 KB) | 127 ms | 49 ms | 75 → 64 MB |

Local integration (Inngest Dev Server, `supabase functions serve`, fake Firecrawl replaying the three spike
responses, page limit 3 through `organization_usage_limits`): `/`, `/work`, `/services` stored with link graph,
metadata, questions and fingerprints; `/contact` skipped (`budget`); 3 usage rows; reservation released; largest
step output 211 bytes. Content hashes and SimHash equal the Node extraction of the same pages.

Parser resources (follow-up review, Node 26 on the development laptop, fresh process per case, 2,000,000-character
cap; Supabase Edge Functions allow 256 MB memory and 2 s CPU per worker):

| Crafted input | Before (no parse budget) | After |
|---|---|---|
| 500 distinct unclosed `<b>` + 500 `<p>` (7 KB) | 0.5 s parse, 364 MB RSS | refused in 0.2 s, 140 MB |
| 2,000 × 2,000 of the same (29 KB) | 10.1 s parse, 1.8 GB RSS | refused in 0.3 s, 141 MB |
| 4,000 × 4,000 (57 KB) | process crashed (heap exhausted) | refused in 0.2 s, 144 MB |
| 2 MB of nested `<div>` | 1.6 s parse, 681 MB | refused in 0.4 s, 226 MB |
| 2 MB of unclosed `<b>` | 3.9 s parse, 809 MB | refused in 0.8 s, 223 MB |
| 2 MB ordinary text / attributes / comment | 0.1–0.6 s parse, ≤ 233 MB | parsed in 0.2–0.5 s, ≤ 182 MB |

RSS includes Node's ~55 MB baseline. The post-parse depth limit does not bound the parser; the node budget does.

Not yet (as of 4.4): `inlinks_internal` has no writer (done in 4.5a); `srcset`/`picture`/lazy `data-src` are not read; links are
followed from the first 500 distinct targets only; the worst refused inputs still reach about 170 MB above the
runtime baseline, so memory headroom under the 256 MB Edge limit should be re-measured in the Deno runtime (4.9).

### 15.5 Phase 4.5a as built (page rules and internal inlinks)

Migration `20261203090000_page_audit_rules.sql`; rules in `supabase/functions/_shared/crawl/rules/`
(`engine.ts` catalog and evaluation, `types.ts`, `signals.ts` evidence gates, one module per category);
`failed-page.ts`; changes in `page-builder.ts`, `page-step.ts`, `outbound.ts` and the site store.

- **Engine.** `evaluatePageRules(record, { inSitemap })` reads only the stored page record, so the same record
  always gives the same findings and a stored page can be re-evaluated. Every finding has `rule_id`,
  `rule_version`, `category`, `severity`, `title`, page-specific `description`, `evidence` (JSON object ≤ 32 KB),
  `recommendation` and `subject` (null for page rules). The fingerprint is `sha256(rule_id | page url | subject)`,
  filled by the existing trigger, so the same issue on the same URL matches across runs.
- **Persistence.** `save_crawled_page` validates (≤ 50 findings per page, evidence objects ≤ 32 KB; column checks
  for id, category, severity and lengths) and stores the findings with the page in one transaction, once (a
  retried save stores nothing twice; `on conflict (run_id, fingerprint) do nothing`). `fetch_status` is always
  `fetched` there. `complete_crawl_url` gained `p_failed_page jsonb default null` (the 4-argument form was replaced
  by the 5-argument one): when the URL ends as `failed`, a page row with `fetch_status = 'failed'`,
  `fetch_error_code`, redirect chain (if our request got one), signal provenance and findings is stored in the
  same transaction, and the frontier row points at it. Retries and skips store nothing. `pages_done` counts fetched
  and failed rows alike (consistent with `pages_total` = fetched + failed). `claim_crawl_urls` also returns
  `source`, so the worker knows sitemap-listed URLs. All functions stay service-role only.
- **Evidence gates** (`signals.ts`). HTML rules apply only to fetched pages with a 2xx status (error pages get
  `availability.http_error` only). A family that is `unavailable` or `not_checked` never yields a "missing"
  finding. A truncated family yields only what its kept items prove (two H1s; never "no H1" or a level skip). A
  head field cut at its storage limit is a lower bound: reported long, never short or missing. Lengths count code
  points. `canonical.missing` needs the rendered head, the response headers (Link header) and the parsed source
  head all without a canonical. `content.thin` uses HTML word counts only (`word_count_source = 'html'`, content
  `collected`). Structured data counts syntax errors only, not blocks too large to parse.
- **Provenance fix.** Provider markdown no longer makes the `content` family `collected`; `word_count` may still
  come from markdown and says so in `content_stats.word_count_source` (`html` | `provider_markdown` | `none`).
  Canonical declarations from both sources are kept as evidence (`content_stats.canonical`: ≤ 10 candidates and
  the invalid count).
- **Extractor `html-v3`.** The hardening commit changed hidden-content handling and fingerprint completeness, so
  the version moved from `html-v2`; `fingerprintsComparable()` allows a comparison only when both versions are
  equal and both hashes exist.
- **Redirect loops.** `fetchVerified` keeps the URLs it requested (without fragment) and throws `REDIRECT_LOOP` when
  a redirect target repeats one, before the redirect cap applies.
- **Inlinks.** `inlinks_internal` is nullable with no default; existing zeros (never calculated) were set to null.
  `write_run_summary` first calculates, per page of the run, the number of distinct fetched pages of the same run
  with an internal link whose target hash equals the page's URL hash, excluding the page itself. Idempotent;
  homepage runs and runs that end before aggregation keep null. The summary now classifies failed pages as
  `failed` instead of `unknown`.

Rule catalog (engine v2; version 2 marks rules carried over from M2 with changed evaluation):

| Rule | v | Severity | Fires when | Not when |
|---|---|---|---|---|
| `availability.not_found` | 1 | high | fetched, 404 or 410 (follow-up) | status unknown |
| `availability.access_restricted` | 1 | medium | fetched, 401 or 403 ("can be intentional") (follow-up) | |
| `availability.rate_limited` | 1 | low | fetched, 429 (an analysis limitation) (follow-up) | |
| `availability.server_error` | 1 | high | fetched, 5xx (follow-up) | |
| `availability.http_error` | 2 | medium | fetched, any other 4xx (v1 was critical for every status ≥ 400) | status unknown |
| `availability.fetch_failed` | 2 | high | failed page row (error code and attribution in evidence) | fetched pages |
| `availability.redirect_chain` | 1 | medium | own request: > 2 hops, or `TOO_MANY_REDIRECTS` (hops ≥ 6, lower bound) | redirects not checked, other errors, loop |
| `availability.redirect_loop` | 1 | high | own request: `REDIRECT_LOOP` (also for failed pages) | `TOO_MANY_REDIRECTS` |
| `metadata.title.missing/long/short` | 2 | medium/low/low | rendered head read; none or empty / > 60 / < 10 characters | head unavailable; capped title not short or missing |
| `metadata.description.missing/long/short` | 2 | low | rendered head read; none or empty / > 160 / < 50 characters | as above |
| `headings.h1.missing` | 2 | medium | complete outline, 0 H1 | truncated or unavailable outline |
| `headings.h1.multiple` | 2 | low | ≥ 2 H1 seen (`lower_bound` when truncated) | outline unavailable |
| `headings.level_skipped` | 2 | low | complete outline, level jumps by > 1 (first skip and count) | truncated; starting below H1 |
| `canonical.missing` | 1 | low | no canonical in rendered head, Link header or parsed source head | headers or rendered head not read |
| `canonical.multiple` | 1 | medium | different canonical targets (candidates) | |
| `canonical.invalid` | 1 | medium | any declaration not a valid http(s) URL | |
| `canonical.points_elsewhere` | 1 | low | single canonical to another URL ("often intended") | |
| `structured_data.parse_error` | 1 | medium | JSON-LD syntax error, rendered or source | oversized unparsed block, no HTML |
| `content.thin` | 2 | low | HTML main content < 150 words (heuristic) | markdown fallback, truncated content |
| `indexability.noindex_in_sitemap` | 1 | high | sitemap-sourced URL with a noindex meta (rendered/source) or header | not known to be listed, directives unchecked, canonical elsewhere |

Length and thin-content findings carry `heuristic: true` and `threshold` and describe themselves as advisory
guidelines. Indexability wording is "technical signals", never index status.

Local integration (same recipe as 4.4, fake Firecrawl replaying the recorded responses, 3-page cap): 3 pages,
5 findings (`canonical.missing` ×3, `content.thin` on `/work` and `/services`), inlinks 2/2/2 matching the link
graph with self-links excluded, 0 Firecrawl credits.

**Follow-up after review of `6af11bb`** (commit "M4.5a: Refine failure attribution and evidence persistence";
migration `20261204090000_failure_attribution_sitemap_membership.sql`; `rules/http-status.ts`):

- **Attribution.** Every finding has `attribution` (`website`, `provider`, `crawler_policy`, `unknown`); failed
  pages have `failure_attribution`. A rule's severity applies only to website findings; any other attribution is
  stored as `low`. Failed pages: crawler policy for `UNSAFE_DESTINATION`, `REDIRECTED_OFF_SITE`,
  `INVALID_WEBSITE_URL`; website only when our own request got HTTP 5xx; provider for `FIRECRAWL_*` codes unless
  our own request also failed at the network level (then unknown); everything else unknown.
- **HTTP errors** are split by status class (catalog above). The status comes from the rendering service; it is
  confirmed (website) only when our own request to the URL also got an error status. Our own 2xx/3xx makes it a
  provider observation; no own request makes it unknown. Evidence: `http_status`, `own_request_status`,
  `confirmed_by_own_request`, `observed_by`.
- **Summary** (`analysis_run_summaries`): `findings_total`, `pages_with_findings`, `findings_by_severity` and
  `findings_by_category` count website findings only; `limitations_total`, `findings_by_attribution` and
  `pages_failed_by_attribution` count the rest. Health metrics are not inflated by provider or crawler failures.
- **Frontier closure.** `failed` now always has a failed page row. A lease still open when fetching ends becomes
  `skipped: not_completed`; a lease that expires after its last attempt becomes `skipped: lease_expired`; both
  make a succeeded run partial. Invariant for succeeded runs: page rows = `pages_done` = `pages_total` = summary
  `pages_fetched + pages_failed`.
- **Sitemap membership** is a separate fact: `analysis_crawl_urls.in_sitemap`, set by `record_sitemap_membership`
  (service role, ≤ 1,000 hex hashes per call, discovering or fetching stage) for every in-scope URL a sitemap
  lists, including duplicates of the seed or of URLs already found by links. `source` keeps first-discovery
  provenance. `claim_crawl_urls` returns `in_sitemap`; `indexability.noindex_in_sitemap` uses it.
- **FAQ answer truncation** was inspected and is persisted: `content_stats.answer_words_capped` lists capped
  positions, and `analysis_page_questions.position` uses the same order (database round-trip test).

### 15.6 Phase 4.5b as built (secure internal link verification)

Migration `20261205090000_internal_link_verification.sql`; modules in `supabase/functions/_shared/crawl/links/`
(`types.ts`, `observe.ts`, `classify.ts`, `step.ts`, `phase.ts`, `supabase-link-store.ts`), `step-guard.ts`,
`fetchResponseHead` in `outbound.ts`, link limits in `limits.ts`. No site findings are created (M4.5c).

- **Flow** (stage `verifying_links`, after `close`): `links-plan` → (`link-delay-n` durable sleep, `links-n`)* →
  `links-close` → `summarize`. Durable sleeps carry both the crawl delay between steps and the 30 s confirmation
  wait, so no function blocks for 30 s. Step outputs are counts only (tested ≤ 1 KB).
- **Targets** (`app_private.link_check_targets`): distinct internal, non-fragment link targets on fetched pages of the
  run, minus URLs already assessed (a fetched page, or a failed page attributed to the website). Most-linked first,
  at most `min(200, analysis_crawl_configs.link_check_limit, planned capacity)`. The summary keeps the eligible count.
- **Requests** (`fetchResponseHead`): one HEAD or GET over the same pinned, DNS-validated connection as
  `fetchVerified`, reading only the status line and headers (≤ 32 KiB, 8 s); the reader is cancelled, so a GET never
  downloads the body. Redirects are never followed by the fetcher: `observeLink` follows at most 3 hops itself and
  re-checks scope, robots (stored policies only; an origin without one is `unchecked`, `ROBOTS_NOT_LOADED`) and DNS
  before every hop. A GET to the same URL follows a HEAD answering 400, 401, 403, 404, 405, 410 or 501 (5xx and 429
  are not retried). At most 5 requests per observation. The crawl delay separates every request, inside a step and
  across steps; a delay above 15 s plans no checks (`unchecked`, `CRAWL_DELAY_TOO_LONG`).
- **Accounting**: `begin_link_request` counts each request (HEAD, GET fallback, redirect hop) on its check before
  it is sent and refuses beyond `analysis_crawl_configs.link_request_limit` (default 600 per run). These are our own
  HTTP requests, summarized as `link_check_requests`; Firecrawl usage stays in `provider_usage` only.
- **Outcomes**: `reachable`, `redirected` (2xx after ≥ 1 hop), `confirmed_broken`, `access_restricted` (401/403),
  `rate_limited` (429; stops link verification, the rest `unchecked: RATE_LIMITED`), `temporarily_unreachable` (5xx,
  timeouts, connection and DNS errors), `robots_blocked`, `out_of_scope` (off-site hop, unsafe address),
  `budget_skipped` (request, time or step budget), `unchecked`, and `inconclusive` (redirect loops, more than 3
  hops, invalid responses, other statuses such as 418). `inconclusive` was added to the requested list: those
  targets were checked, so `unchecked` would misstate them.
- **Confirmation**: a first 404/410 (after the GET fallback) sets `awaiting_confirmation` and `confirm_after = now() +
  30 s`. A later step claims it only when due and observes again: 404/410 → `confirmed_broken`; anything else
  decides the outcome (for example 404 then 200 → `reachable`). Both observations are stored. `record_link_check`
  enforces the rule itself: `confirmed_broken` needs a first and a second 404/410 observation and `now() ≥
  confirm_after`; 403, 429, 5xx and timeouts can never be confirmed. HEAD/GET disagreement keeps `head_status`.
- **Idempotency**: checks are leased under the step's key (`<inngest run id>:links-<n>`); a retried step resumes the
  held check, and `record_link_check` ignores a check no longer held under that key, so an observation is stored
  once. Requests sent before a crash stay counted.
- **Limits**: planning reserves 4 steps per target (two observations, worst case one target per step) and 2 ×
  (delay + 2 s) per target in time; before each round `linkCheckBlocker` checks steps (2 + 4 finalize) and worst-case
  time (130 s step + 10 min reserve) and closes the rest as `budget_skipped` (`STEP_LIMIT`, `TIME_LIMIT`). A step
  checks up to 10 targets and starts another only if its worst case still ends within 100 s.
- **Run end**: any finish (cancel, failure, reconciler) closes open checks as `unchecked` (`RUN_ENDED`); an awaiting
  404 is never reported as broken. All link functions require `verifying_links` (close also `aggregating`) and are
  service-role only; members read checks of their organization through the existing RLS policy.
- **Summary**: `broken_links` (confirmed only), `link_targets_eligible`, `link_targets_planned`,
  `link_check_requests`, `link_checks_by_outcome`.

**Follow-up after review of `4ef9134`** (commit "M4.5b: Harden link verification replay and evidence";
migration `20261206090000_link_verification_hardening.sql`):

- **Database-authoritative replay.** A link step returns `link_check_status` (pending, awaiting, confirmation
  wait, persisted `stop`) instead of local counters; `maxNew`/`started` are gone. A recorded 429 is a persisted
  stop: `claim_link_check` returns nothing and `begin_link_request` answers `stopped` once any check of the run is
  `rate_limited`, so a step replayed after a crash cannot send again. A spent request budget is reported as
  `stop = REQUEST_LIMIT`.
- **Crawl delay across retries and duplicates.** `analysis_crawl_configs.link_last_request_at` holds the run's last
  request time (wall clock). `begin_link_request` returns `send` (counted, time set), `wait` (with `wait_ms`;
  nothing counted), `budget` or `stopped`; the run row lock serializes concurrent callers. `record_link_check` also
  sets the time when an observation ends, so the next target waits from the end of the previous response.
  Within an observation, the in-step pause still follows each response. The guarantee is between request grants;
  a request is sent right after its grant.
- **Duplicates.** `record_link_check` takes the observation count the caller claimed; a record from a duplicate
  that claimed before another observation was stored is ignored. Requests sent by duplicates are counted.
- **Evidence validation** (`app_private.link_observation_outcome`): required fields and types; statuses 100–599;
  hops 0–3 within the followed redirects; ≤ 5 requests, each with method, sanitized URL and exactly one of status
  or error; earlier requests must be followed redirects or a HEAD with a fallback status followed by a GET of the
  same URL; top-level method and status mirror the last request; refusals and errors consistent with the last
  request; a final HEAD with a fallback status is incomplete. The stored outcome must equal the implied one, the
  error code must match, and every request listed must have been counted. URLs: http(s), no credentials,
  fragment or whitespace, ≤ 2,048 characters.
- **Confirmation** also needs the second observation recorded ≥ 30 s after the first observation's own
  `observed_at` (not only `confirm_after`) and at the same `final_url`. A second 404/410 at another destination is
  `inconclusive` (`DESTINATION_CHANGED`).
- **Redirect evidence.** Each request stores `{method, url, status, error}`; `url` is the URL requested (fragment
  and credentials dropped), the check's `url` is the original target and `final_url` the last URL reached or
  refused. A destination outside the site keeps only origin and path (no query). `broken_via_redirect`
  (confirmed only) and the summary's `broken_links_via_redirect` separate links that redirect to a broken page.
- **Integration**: `supabase/functions/_integration/` (docs/testing/link-verification-integration.md) runs the real
  worker, store and Inngest durable execution against the local database with scripted status answers.

### 15.7 Phase 4.5c as built (site-wide rules and aggregation)

Migration `20261207090000_site_rules.sql`; engine in `supabase/functions/_shared/crawl/site-rules/` (`types.ts`,
`common.ts`, `duplicates.ts`, `links.ts`, `declared-targets.ts`, `orphans.ts`, `engine.ts`,
`supabase-site-rule-store.ts`); `crawl/url-redact.ts`.

- **Final M4.5b safeguard (send window).** Reproduced first: a worker authorized at t0 that stalled before writing
  could send after a second worker authorized at t0 + delay. Now every authorization opens a 1 s send window that
  starts before the authorization is requested; `fetchResponseHead` refuses to write after it
  (`SEND_WINDOW_EXPIRED`, nothing sent) and the step asks for a fresh authorization (the expired one stays counted;
  after two retries the step fails and its retry resumes the held check; an unsent request is never recorded as
  an observation). `begin_link_request` authorizes nothing before `max(last authorization + 1 s, end of last
  observation) + crawl delay` (`link_last_grant_at`), so any two writes are at least the crawl delay apart, whatever
  stalls, retries or duplicates occur. A check no longer held under the key answers `lost` (the duplicate drops it).
  Cost: up to 1 s more per request.
- **Sensitive query values** (names matching token, secret, password, session/sid, signature/sig, api key/key,
  auth, credential, code, otp, nonce, jwt, ticket) are replaced by `REDACTED` in link-check evidence (request URLs,
  `final_url`) and in every site-finding description and evidence. URL identity (frontier, link graph,
  `analysis_url_checks.url`, page URLs) keeps the URL as the website published it. Outbound diagnostics log no URLs.
- **Flow.** The `summarize` step: transition to `aggregating` → `site_rule_input` (one bounded snapshot; calculates
  crawl-scoped inlinks first) → `evaluateSiteRules` (pure, deterministic; no network request) →
  `save_site_findings` (findings, `analysis_finding_pages`, per-rule coverage; one transaction) →
  `write_run_summary`. The step returns counts only.
- **Persistence.** A finding about one page is page-scoped (`page_id`); groups and link targets are site-scoped.
  Fingerprint `sha256(rule_id | page url | subject)` with stable subjects (`title:<sha256 of normalized title>`,
  `content:<extractor>:<hash>`, `near:<extractor>:<sha256 of member URLs>`, `url:<sha256 of target>`,
  `canonical:…`, `alternate:…`). Retries insert nothing twice (fingerprint and primary-key conflicts); affected
  pages must belong to the run; at most 1,000 findings per run and 300 affected pages per finding (the page ceiling);
  evidence ≤ 32 KB. Page-level findings are untouched.
- **Snapshot bounds.** Pages of the run (≤ 300), link checks (≤ 200), link targets with outcomes plus at most 500
  robots-blocked targets, each with up to 300 linking pages, and frontier counts. The 300-page / 200-target worst case
  (with 20 hreflang alternates per page) is evaluated in 0.59 s in Node on the development laptop (unit test, one
  run, including test setup); CPU in the Deno Edge runtime (2 s limit) is part of the mandatory M4.9 measurement.

Rule coverage matrix (engine v2 site rules, all `website` attribution):

| Rule | v | Severity | Evidence used | Compared / judged only when | Never |
|---|---|---|---|---|---|
| `metadata.title.duplicate` | 1 | medium | normalized title (NFKC, whitespace, case) | fetched 2xx, rendered head read, title not capped, not noindex, not canonicalized elsewhere | missing or empty titles |
| `metadata.description.duplicate` | 1 | low | normalized meta description | as above | as above |
| `content.duplicate` | 1 | medium | `content_hash` | content `collected` from HTML, `fingerprintsComparable()` (same extractor), not noindex/canonicalized | truncated or markdown-only content, other extractor versions |
| `content.near_duplicate` | 1 | low, advisory (`heuristic`) | SimHash Hamming ≤ 3 | as above and ≥ 50 HTML words; exact groups compared once by a representative | a cluster that is one exact group (already reported) |
| `links.internal.broken` | 1 | high | link check `confirmed_broken`, not via redirect | — | 429, 401/403, 5xx, timeouts, DNS, unchecked, inconclusive, budget-skipped |
| `links.internal.redirects_to_broken` | 1 | high | `confirmed_broken` with `broken_via_redirect` | — | as above |
| `links.internal.redirected` | 1 | low | check `redirected`, final URL | — | — |
| `indexability.blocked_by_robots_but_linked` | 1 | medium ("can be intentional") | frontier `skip_reason = robots` or check `robots_blocked` | linked from a fetched page | — |
| `canonical.points_to_non_200` | 1 | high | target page with a website-attributed availability finding, or check `confirmed_broken` | canonical points elsewhere, in scope | external targets; unassessed or inconclusive targets (counted in coverage) |
| `international.hreflang_invalid` | 1 | low | `content_stats.hreflang_invalid` | head read | — |
| `international.hreflang_target_unavailable` | 1 | medium | as canonical | in-scope alternate | external or unassessed alternates |
| `international.hreflang_missing_return_link` | 1 | low | both pages' hreflang lists | both pages fetched 2xx with complete, untruncated head | alternates not crawled, incomplete or external |
| `links.orphan_in_sitemap` | 1 | low, advisory ("potential") | `in_sitemap`, crawl-scoped inlinks = 0 | no frontier URL left for limit, budget, time, step, depth, provider or lease reasons, nothing pending, no failed page | seed page, failed pages, limited crawls |

The architecture's earlier sketch named the hreflang rules `.missing_return_link`; they are
`international.hreflang_missing_return_link` and `international.hreflang_target_unavailable` (new, from the brief).
`links.internal.redirects_to_broken` is new (brief, Step 4). `links.orphan_in_sitemap` and the near-duplicate rule are
low and advisory (the earlier sketch said medium) because a limited crawl cannot prove either.

- **Coverage** (`analysis_run_summaries.site_rule_coverage`): per rule `status` (`evaluated` / `not_evaluated` with a
  reason such as `insufficient_crawl_coverage`), items `evaluated`, `findings`, and `skipped` by reason (`missing`,
  `capped`, `not_observed`, `not_fetched`, `http_error`, `non_indexable`, `canonicalized`, `content_incomplete`,
  `no_simhash`, `too_few_words`, `not_confirmed`, `external_target`, `not_assessed`, `inconclusive`,
  `alternate_not_crawled`, `alternate_incomplete`, `page_incomplete`, `finding_limit`, …).
- **Summary additions**: `findings_by_rule`, `duplicate_groups` (title, description, exact, near),
  `broken_link_source_pages`, `redirected_links`, `crawl_limitations` (partial, frontier skips by reason, link checks
  without a conclusion), `usage` (`firecrawl`: requests, credits reported / estimated, requests without a credit
  basis, by outcome; `direct_http`: link-check requests). No score, ranking or AI-visibility metric.
- **A complete crawl has no broken-link findings by construction**: every linked in-scope page is fetched, so a
  missing page is a page-level `availability.not_found` finding (with its crawl-scoped inlinks), not a link check;
  broken-link findings come only from link checks of targets the crawl did not fetch.

**Follow-up after review of `7f08f56`** (commit "M4.5c: Refine site-rule evidence and coverage"; migration
`20261208090000_site_rule_refinements.sql`, which keeps the M4.5c functions as `app_private.*_v1` and extends them):

- **Near-duplicate clusters** (`content.near_duplicate` v2) stay connected components, described as such: the
  description says the group is linked through the listed pairs and that not every pair is necessarily similar.
  Evidence: `grouping: connected_pairs`, direct `pairs` (≤ 50, sorted), `pairs_total`, `pairs_capped`.
- **Orphan coverage** (`links.orphan_in_sitemap` v2) is also skipped with an explicit reason when any fetched 2xx page's
  outgoing links were not completely extracted (`incomplete_link_extraction`, count in `pages_with_incomplete_links`;
  links `truncated` at 500, `unavailable` or `not_checked`), when sitemap reading stopped at a discovery limit
  (`sitemap_truncated`, now persisted on `analysis_runs`), or when the frontier reached `max_frontier_urls`
  (`discovery_limit_reached`). Pages blocked by robots.txt are recorded (`robots_blocked_pages_not_read`) but are not
  a gap: compliant crawlers do not read their links either. Links on non-2xx pages are not required.
- **Referring pages of crawled error pages**: new rule `links.internal.to_unavailable_page` (v1) for crawled pages of the
  run whose own-request status showed a problem (website-attributed availability finding), with every referring
  page. Evidence `observations: 1`, `confirmed_twice: false`; the wording never says confirmed. Severity by problem:
  missing / redirect loop medium; restricted, server error, other HTTP error low. Pages whose status only the
  rendering service saw are skipped (`unconfirmed_status`). `links.internal.broken` still needs two observations.
- **Canonical and hreflang targets** (`canonical.points_to_non_200` v2, `international.hreflang_target_unavailable` v2)
  keep the specific problem (`target_problem`: `missing`, `restricted`, `server_error`, `redirect_loop`,
  `http_error`), `http_status`, `observations` (1 crawled page or single check; 2 confirmed check) and
  `confirmed_twice`, with severity and remediation per problem (canonical: missing / redirect loop high, restricted /
  other HTTP error medium, server error low and "may be temporary"; hreflang: missing / redirect loop medium, others
  low). A link check that answered 401/403 is restricted, 5xx a server error; timeouts and network errors
  (`inconclusive_timeout_or_network`), 429 (`inconclusive_rate_limited`) and unchecked targets are skipped, as is a
  crawled page whose problem was not confirmed by our own request (`inconclusive_unconfirmed_status`).
- **Finding limits.** Findings record `origin` (`page_rule`, `site_rule`). The engine returns totals
  `{detected, stored, omitted}` (detected = stored + omitted; omitted equals the `finding_limit` counts in coverage);
  `save_site_findings` validates them. The summary shows `page_findings`, `site_findings_stored`,
  `site_findings_omitted` and `site_findings_detected`; `findings_total` = page + stored site findings (website). The
  1,000 limit applies to site findings only; page findings are limited per page (50) when saved.
- **Request timing.** The authorization window and its tests are unchanged. The guarantee is about when our worker may
  write a request: two writes are at least the crawl delay apart. It is not a guarantee of network arrival spacing:
  TCP/TLS setup, retransmissions, proxies and the website's own queues can bring two requests closer together (or
  further apart) by the time the server processes them.

### 15.8 Phase 4.6 as built (server-side audit queries)

Migrations `20261209090000_audit_queries.sql` (manifest, helpers, reassessment reference data),
`…090100_audit_reassessment.sql`, `…090200_audit_read_functions.sql`, `…090300_audit_read_functions_2.sql`,
`…090400_audit_compare.sql` (comparison and grants). No index migration: none was justified by measurement (below).

**Read architecture.** Eleven `public.audit_*` functions, `language plpgsql stable`, **security invoker** (no
`security definer` anywhere in the audit code; a pgTAP test asserts it), `search_path = ''`,
`plan_cache_mode = force_custom_plan`. They run with the caller's Clerk-derived identity, so the existing row-level
security on every analysis table decides what is visible. Each first reads the requested run of the requested
project; if it is not visible the answer is `{"status":"not_found"}` and nothing else (other tenants, other projects
and unknown ids look the same). Execute is revoked from `PUBLIC` and `anon` and granted to `authenticated` and
`service_role` only; helpers live in the unexposed schema `audit_internal`. Statement time is bounded by the
`authenticated` role's `statement_timeout = 8s`.

| Function | Returns |
|---|---|
| `audit_run_overview(project, run)` | run facts (scope, status, partial, manifest source, sitemap truncation), counts (all, website, limitations, page, site; by severity and category for website findings; by attribution), pages (total, fetched, failed, by status class), link targets (checked, unchecked, by outcome), stored summary (stored / omitted / detected site findings, skipped pages, crawl limitations, usage) |
| `audit_finding_facets(project, run, filters)` | exact counts of the matching findings by severity, category, attribution, origin, rule |
| `audit_findings(project, run, filters, sort, cursor, limit)` | findings list without evidence; filters `severity[]`, `category[]`, `attribution[]`, `rule[]`, `origin`, `scope`, `page_id`, `affects_page_id`, `q` (title, rule id, redacted URL of the finding's page or a page it lists); sorts `severity`, `title` |
| `audit_finding(project, run, finding)` | one finding with its evidence (stored at most 32 KB), redacted (masked display column since M4.6.1) |
| `audit_finding_pages(project, run, finding, filters, cursor, limit)` | affected or referring pages of a finding |
| `audit_pages(project, run, filters, sort, cursor, limit)` | pages with website finding counts and site findings listing them; filters `q`, `status_class[]`, `indexability[]`, `fetch_status[]`, `in_sitemap`, `has_findings`; sorts `url`, `http_status`, `findings`, `words` |
| `audit_page(project, run, page)` | stored observations of one page (its findings are read through `audit_findings`, paginated) |
| `audit_link_targets(project, run, filters, sort, cursor, limit)` / `audit_link_referrers(project, run, check, cursor, limit)` | link-checked targets with outcome and referring-page counts; the fetched pages linking to one target |
| `audit_history(project, filters, cursor, limit)` | runs newest first with summary counts; since M4.8a also `engine_version`, `rule_manifest_source`, summary `pages_skipped` and `skipped_by_reason` (null when not recorded) |
| `audit_compare(project, base_run, run, filters, cursor, limit, sort)` | comparison (below; `sort` and the filters `q`, `source`, `fingerprint` since M4.8a, §15.10) |

Lists return `{status, snapshot, items, total, returned, has_more, next_cursor, limit}`: `total` is the exact
filtered count, `returned` the items in this response; nothing is truncated silently. `snapshot` is `final` for
finished runs and `live` otherwise (rows can still change; the UI then shows "Page n" without "of m" and says the
data can change). Default page size 25, maximum 100; anything else is `INVALID_LIMIT`. Unknown filter keys or values,
lists over 50 entries, search over 200 characters and unknown sorts are rejected (`INVALID_FILTER`, `INVALID_SORT`,
errcode 22023). `%`, `_` and `\` in searches match literally.

**Cursors.** Opaque base64url `{v:1, t: query type, b: binding, a: id of the last row shown}`, at most 400
characters. The binding is a hash of the query type, project, run(s) (both for comparisons), the normalized filters
and the sort, so a cursor used with any other input is `INVALID_CURSOR`. It carries no URL or other sensitive
value: the anchor row's sort values are read again from the database, and a cursor whose row is no longer in the
result is rejected (the UI then returns to page 1). Every list orders by one tuple ending in a unique id, used
identically in `ORDER BY` and in the keyset comparison; every key is NOT NULL (or coalesced) and NULLS LAST is
stated. URL sorts use the redacted URL (the masked display URL since M4.6.1), so the order of two pages differing
only in a secret does not reveal it.

**Rule manifest.** `analysis_runs.rule_manifest` (`{engine, extractor_version, rules: {id: version}}`) is written by
`record_rule_manifest` in the worker's first step, before discovery or any rule (so partial and failed runs have it),
once (a retried step cannot replace it). It is built from the page-rule catalog and `site-rules/catalog.ts`; the site
engine refuses to emit a finding whose version disagrees with the catalog. Homepage runs use a fixed manifest
verified against `analysis/rules.ts` (twelve rules, all version 1, unchanged since `2259b11`). Site runs recorded
before M4.6 have no manifest and none is inferred.

**Historical comparison** (`audit_compare`). Both runs must belong to the project (under RLS), have succeeded, have the
same scope, and the base run must be older (`incompatible` with reason `same_run`, `run_not_succeeded`,
`scope_differs`, `base_not_older`). Findings pair on their fingerprint (`sha256(rule | page url | subject)`):

| Class | Meaning |
|---|---|
| `persistent` | in both runs, same rule version |
| `rule_changed` | in both runs, different rule versions (never new or resolved) |
| `resolved` | only in the base run, and the newer run reassessed the same subject with the evidence that rule needs |
| `not_reassessed` | only in the base run, without that evidence (reason given) |
| `new` | only in the newer run, and the base run could have observed it (same requirements, applied to the base run) |
| `not_comparable_new` | only in the newer run, without that evidence (reason given) |

Reassessment is rule-specific (`audit_internal.rule_evidence`, one row per manifest rule; a unit test keeps the two
in sync): the other run must have executed the same rule version (manifest; unknown manifest on either side:
`rule_version_unknown`), and for extractor-sensitive rules the same extractor version. Then, per kind:

(Status, link, robots, removed-link and sitemap requirements were tightened in M4.6.1: §15.9.)

- **Status rules** (`availability.not_found` and other HTTP-status rules): the same page with an observed status
  (`status_observed`); a page now answering 500 resolves a 404 finding and the 500 is new; no status:
  `status_unknown`. Not a universal 2xx condition. `availability.fetch_failed`: the page fetched.
- **Page-signal rules** (metadata, headings, canonical declarations, structured data, thin content, hreflang syntax,
  redirects, noindex-in-sitemap): the page fetched, 2xx, every signal family the rule reads `collected`, content rules
  with HTML word counts; noindex-in-sitemap also needs a complete sitemap read. Reasons: `page_not_crawled`,
  `page_failed`, `page_not_2xx`, `signal_incomplete`, `sitemap_incomplete`, `extractor_changed`.
- **Site rules** first need the other run to have evaluated the rule (`rule_not_evaluated`) without findings left
  out by the 1,000 limit (`finding_limit`).
- **Duplicate groups** (titles, descriptions, content, near-duplicates): every affected page reassessed with complete
  observations (`affected_pages_not_reassessed`), and no group of the same rule in the other run sharing two or more
  of those pages (`group_changed`: a changed group fingerprint is not a resolution).
- **Links** (broken, redirects to broken, redirected, to unavailable page): conclusive evidence about the same
  destination (a link check `reachable`/`redirected`, or the crawled destination 2xx without an availability
  finding: `destination_available`), or every referring page reassessed with complete links and none linking to it
  (`links_removed`). Unchecked, restricted, rate-limited or temporarily unreachable destinations still linked are
  `destination_not_reassessed`. Robots findings: the destination crawled or conclusively checked, or links removed.
- **Canonical targets**: the declaring page reassessed (head and response headers); it now declares itself or nothing
  (`declaration_changed`), or the same destination is now available. A different declared string with the target
  unassessed is `declaration_unverifiable`: the subject hashes the normalized target while pages store the
  declaration as written, so a cosmetically different string can name the same destination.
- **hreflang targets**: the page's alternates complete; none left (`declaration_changed`), the destination available,
  otherwise `destination_not_reassessed` or `declaration_unverifiable`. **Return links**: both pages' heads complete.
- **Orphans**: the rule evaluated in the other run (which requires complete discovery and link extraction since
  M4.5c) and the page fetched (`orphan_coverage_insufficient` otherwise).

The response also carries `coverage` (fetched pages of both runs, base pages reassessed, extractor compatibility,
limitations such as `base_run_partial`, `compared_rule_versions_unknown`, `extractor_changed`) and counts per class and
per reason. Page rules are judged set-based (one join with the other run's page of the same URL key); site rules go
through `audit_internal.site_reassessment` (a few hundred calls at most).

**URL privacy and its limits (superseded by M4.6.1, §15.9 and ADR 0005).** Responses redact sensitive query values (the parameter names of `crawl/url-redact.ts`)
and URL credentials in URLs, descriptions and evidence (strings and object keys, to 8 levels; deeper content is
omitted), and search matches the redacted form only. **This is display minimization, not a security boundary:**
`authenticated` keeps table-level SELECT on every analysis table, so a member of the organization can read the stored
values (URLs, evidence, link targets, check observations) directly through PostgREST, as before M4.6 (a pgTAP test
documents this). The tenant boundary is row-level security, which is unchanged and tested for every function and
table. Closing the in-organization gap needs a deviation from the approved invoker-only design (protected
projections or narrowly scoped definer functions); a design is proposed for review in DEVELOPMENT_STATUS and not
implemented.

**Frontend.** `src/lib/api/auditApi.ts`, `auditRpc.ts`, `auditSchemas.ts` (zod for every response) and
`auditComparisonApi.ts` (link targets, comparisons; screens in 4.7/4.8). Hooks in `useAudit.ts` key every query by
project, run and all inputs and pass React Query's abort signal; Previous / Next use a cursor stack
(`cursorPages.ts`) keyed by the inputs, so changing run, filters or sort returns to page 1 in the same render and a
cursor is never sent with other inputs; refresh returns to page 1. Search is debounced (250 ms). Site findings are
listed (they were dropped by the old inner join), all nine categories are known (four were rejected), page details
and affected pages are paginated, and the UI separates website issues from analysis limitations, page from
site-wide findings, stored from omitted findings, measured values from observations not collected, and partial from
complete crawls. Audit cache entries are removed when the active organization changes; the whole cache is cleared
when a different user signs in.

**Measured performance** (local stack, laptop, through PostgREST with RLS, 20 calls after 2 warm-ups; seeded with
`scripts/bench/audit-seed.sql`: 3 organizations, 66 runs, 64,860 findings, 591,100 links; a 300-page run holds
15,250 findings, 142,700 links, 200 link checks):

| Query (300-page run unless stated) | p50 ms | p95 ms | Bytes |
|---|---|---|---|
| overview | 21.9 | 23.0 | 5,715 |
| facets / facets with combined filters and search | 21.2 / 13.8 | 24.0 / 14.7 | 1,349 / 500 |
| findings first page / next page (cursor) | 36.4 / 38.6 | 38.1 / 40.0 | 15,235 / 15,301 |
| findings, combined filters and search / title sort, 100 | 17.5 / 40.9 | 21.8 / 46.6 | 14,996 / 60,524 |
| findings, affected-page URL search | 49.8 | 66.9 | 14,801 |
| findings of one page / site findings listing one page | 7.5 / 13.9 | 10.3 / 15.1 | 14,594 / 11,436 |
| finding detail / affected pages (300) / page detail | 5.3 / 8.6 / 5.7 | 5.6 / 13.9 / 6.1 | 770 / 4,347 / 1,035 |
| pages, URL sort / findings-per-page sort (100) / status filter and search | 24.8 / 26.6 / 24.9 | 25.6 / 28.9 / 26.9 | 7,775 / 30,392 / 7,787 |
| link targets / referrers | 11.2 / 6.3 | 11.6 / 8.2 | 6,308 / 4,133 |
| history (44 runs) | 5.9 | 6.3 | 11,688 |
| comparison 300 vs 300 pages (18,300 rows, 20% changed), first page / resolved only | 1,486 / 1,388 | 1,543 / 1,672 | 13,176 / 13,299 |
| 10-page run: overview / findings / pages | 10.3 / 10.5 / 7.7 | 11.7 / 11.3 / 8.8 | |
| 100-page run: overview / findings / pages | 10.0 / 12.8 / 11.6 | 10.6 / 14.2 / 12.7 | |

Concurrency: 10 users of three tenants each loading a dashboard (overview, facets, findings, pages, history) at
once, 5 rounds, 250 requests: p50 177 ms, p95 342 ms per request, round wall time p50 283 ms (max 440 ms). Isolation
checked in the same run (another tenant gets `not_found`).

Changes made because of the measurements (each re-measured): pure helpers inlinable (no `SET` clause); search matches
the run's pages once instead of per finding (249 → 50 ms); lists materialize ids and sort keys only; overview and
facets count in one pass with grouping sets (48 → 22 ms); per-page counts aggregated once per run instead of
correlated (51 → 26 ms in the database); comparison page rules set-based, site-rule lookups batched (4.5 s → 1.4 s);
`plan_cache_mode = force_custom_plan` (PL/pgSQL switched to a generic plan after five calls and the pages query went
from 22 to 123 ms; a pgTAP test guards the setting).

**Indexes.** None added. Existing run-scoped indexes serve every query (findings `(run_id, severity_rank, title, id)`,
`(run_id, page_id)`, `(run_id, fingerprint)`; pages `(run_id, normalized_url, id)`, `(run_id, url_hash)`; finding
pages `(page_id)`, `(finding_id, page_id)`; links `(run_id, to_url_hash)`, `(page_id, to_url_hash)`; checks
`(run_id, url_hash)`; runs `(project_id, created_at desc)`). Each function scans one run (at most ~16,000 findings) to
return exact counts, so an extra ordering index does not remove work. Candidates measured with
`scripts/bench/audit-index-candidates.sql` (median of 15 in-database calls, without / with): `pg_trgm` GIN on
`analysis_findings.title` 48.9 / 45.8 ms (title search) and 44.7 / 45.2 ms (URL search); `(run_id, title,
severity_rank, id)` 33.6 / 33.3 ms (title sort); `(run_id, attribution, severity_rank, id)` 29.1 / 29.1 ms and 17.3 /
17.4 ms (list, facets); `(run_id, page_id, attribution)` 2.9 / 3.0 ms and 22.0 / 19.2 ms (page findings, pages
sort); `analysis_url_checks (run_id, outcome, id)` 6.0 / 8.2 ms. No gain beyond noise, so none justifies its write
cost.

### 15.9 Phase 4.6.1 as built (read boundaries and comparison evidence)

Migrations `20261210090000_audit_display_columns`, `…090100_audit_comparison_evidence`,
`…090200_audit_read_boundaries` (forward-only; no existing migration changed). Decision record: ADR 0005.

**Read boundaries.** Browser roles lose table-level `SELECT` on every analysis table and on `projects` and read
explicit column allowlists. They never see original URLs, nested evidence, link targets and anchor text, check
observations, lease tokens, robots files, crawl configurations, page sub-tables, provider usage, budget reservations,
`projects.verification_token` or `projects.business_context`. Stored generated columns hold the masked display
values (rules in ADR 0005: every query value `***`, credentials and fragments removed, token-like path segments
`***`, every URL inside text and JSON masked, depth and length capped). Every RPC reads only these columns (contracts
unchanged), and search and URL sort match the masked form. The read-time redaction functions are removed. Default
privileges of the migration role no longer expose new tables, sequences or functions. `supabase/tests/audit_privileges_test.sql`
pins the browser roles' full read/write/execute inventory, and `tests/security/audit-boundary.test.ts`
(`npm run test:security`) probes the local PostgREST over HTTP.

**Comparison evidence** (each defect reproduced on `aff82f1` by a failing pgTAP case first; `audit_compare_test.sql`,
section "M4.6.1"):

| Rule kind | Before | Now |
|---|---|---|
| HTTP-status findings | Any observed status resolved them, including a provider-only 200 while our own request was never sent, and our own request still answering 404 while the provider saw 500 | A **website**-attributed finding (confirmed by our own request) needs our own request to answer (`own_status_not_checked`); either source still in the failing class keeps it (`status_still_observed`); a different failure (404 → 500 or 403) is **`superseded`** (`different_failure`), never `resolved`; restoration needs both sources non-failing (`availability_restored_confirmed`); provider/unknown-attributed findings are restored by a 2xx of the reporting source (`availability_restored`). The same requirements decide `new` |
| `availability.fetch_failed` | Fetched = resolved | A website-attributed failure also needs our own request to answer; a failing status is `superseded` |
| Broken links, canonical and hreflang targets | A crawled destination answering 2xx to the provider resolved a twice-confirmed broken link | The crawled destination must answer 2xx to the provider **and** to our own request, without a website availability finding; or a conclusive link check (our requests). The two-observation confirmation is unchanged |
| Removed links | Every referring page reassessed with complete links and none still linking | Also no page anywhere in the newer run links to the destination, and the run's link coverage is complete (not partial, every fetched 2xx page's links collected; otherwise `link_coverage_incomplete`) |
| Robots | Any frontier row whose skip reason was not `robots` | Only states that exist after a robots check (verified in `discovery.ts`, `page-step.ts`, `transition_analysis_run`, `skipPending`): non-seed `pending`/`leased`, `fetched`/`failed`, and non-seed rows skipped from pending or leased (`limit`, `budget`, `provider_unavailable`, `time_limit`, `step_limit`, `not_completed`, `lease_expired`); or a conclusive link check. Never `out_of_scope`, `non_html` (recorded at discovery before robots), `duplicate_redirect` (recorded without a check), `depth`, or an unclaimed seed |
| noindex in sitemap, orphan candidates | Signals collected and the sitemap read not truncated; orphans resolved by any evaluation | The page must still be known listed in a complete read of the newer run (`sitemap_membership_unverifiable` otherwise): failed sitemap files are not recorded, so absence never establishes removal |
| Attribution | Invisible | Items carry `base_attribution` and `attribution`; `counts.attribution_changed` counts persistent findings whose attribution changed |

New class `superseded` (rank after `resolved`); the zod schema and API test accept it. Pages are read through the
`audit_internal.page_facts` type (keys, statuses and signal states only) and matched by `url_key_hash`.

On the integration harness's real runs, the M4.6 result "1 resolved by `links_removed`" is now `not_reassessed:
link_coverage_incomplete`: both runs are partial (one page skipped by budget), so a link no longer seen on the
crawled pages may still exist on the skipped one.

**Migration and upgrade** (local stack, benchmark seed: 1,370 pages, 64,860 findings, 1,200 link checks):

| Measure | Result |
|---|---|
| Rebuild from empty (`supabase db reset --local`) | 30.7 s (M4.6: 30.9 s) |
| Upgrade of the populated M4.6 database (`supabase migration up --local`) | 21.5 s, of which table rewrites: findings 18.9 s, pages 0.25 s, link checks 0.06 s; every row backfilled (0 missing display values; `url_key_hash` = `url_hash` on all 1,370 site pages) |
| Storage | Findings 67.3 → 74.7 MB after the upgrade (+11%), 67.0 → 82.0 MB inserting the same seed fresh (+22%); pages and checks ±0.2 MB; database +2.4% (upgrade) / +5% (fresh) |
| Write overhead | Masking in PL/pgSQL, ~0.29 ms per finding row: the seed took 59.6 s instead of 40.6 s |

**Read performance** (same machine and seed, same day, 20 calls after 2 warm-ups; M4.6 → M4.6.1, p50 ms):
300-page overview 24.7 → 24.6; facets 22.8 → 24.3; findings first page 40.2 → 41.7, next page 42.2 → 41.8, URL search
53.4 → 49.0, title sort 43.5 → 45.0; finding detail 5.9 → 5.3; pages URL sort 26.1 → 25.6, findings sort 27.7 → 26.5,
status and search 27.7 → 25.9; page detail 5.9 → 6.2; link targets 12.2 → 11.5; referrers 6.6 → 7.0; history 6.2 →
6.6; **comparison 300 × 300 1,683 → 1,509** (p95 2,024 → 1,649), resolved only 1,625 → 1,439. Concurrency (250
requests): p50 192 → 207 ms, p95 394 → 364 ms. The first M4.6.1 draft measured the comparison at 3,550 ms: a subquery
in `reassessment` (sitemap branch) and `page_gap` (signal families) prevented inlining (12,900 + 19,380 function
calls). The sitemap lookup moved into `sitemap_listed` and the signal check became a jsonb containment against
`rule_evidence.signals_required`; a pgTAP test asserts both are inlined.

**Indexes.** None added: no read regressed, and the new keys are used inside run-scoped scans that existing
indexes already serve.

**Final safeguards** (targeted review of `ba66e7c`; migration `20261211090000_audit_final_safeguards`, forward-only).
Each defect was reproduced first by a failing pgTAP case (`audit_privileges_test.sql` and `audit_compare_test.sql`,
sections "M4.6.1 final safeguards"; 25 assertions failed on `ba66e7c`, every control passed):

| Area | Defect on `ba66e7c` | Now |
|---|---|---|
| `mask_segment` | `john%40example.com`, `%2540`, full-width `＠` and its encoding, grouped keys (`AB12-CD34-EF56-GH78`) and letters-only random-case tokens came back unmasked | Encoded (and double-encoded) `@` and full-width `@` are matched without decoding, so malformed encodings (`%E0%A4%A`, a bare `%`) can neither fail nor hide one; 3+ groups of 3–12 letters and digits with at least three mixed groups are masked; a 20+ character token whose case changes at one character in three or more is masked. Ordinary slugs (`top-10-tips-for-2024`, `iphone-15-pro-max`) and CamelCase words stay readable |
| `mask_text` | Only absolute and protocol-relative URLs were masked: `/reset?token=…`, `./…`, `../…`, `reset?token=…` and `href=/a?session=…` in descriptions, recommendations and evidence (values and keys, at any depth) were shown as stored. The search-and-replace pass could also leave a longer URL unmasked after masking a shorter one inside it | One pass over runs of URL characters: each run keeps its leading text and has the reference from its first `scheme://`, `//`, `/` or `?` masked by `mask_url`. Ordinary slashes and question marks pass through unchanged; a closing parenthesis directly after a query value is masked with it |
| Availability (`status_evidence`, `fetch_evidence`) | Any status below 400 restored a 404 or a failed fetch: an unresolved 301 seen by both sources, our own request stopping at a 302, an informational 103, a provider 304 | Only 2xx restores. A 1xx or 3xx from either source is `status_inconclusive` (`not_reassessed`), neither restored nor a different failure. Link checks were already 2xx-only (`redirected` means 2xx after redirects) |
| `link_coverage_complete` | Counted only fetched 2xx pages: a page answering 503 or 401, a failed page (when `partial` is unset) and in-scope URLs left at the depth limit (not counted in `partial`) did not stop "links removed" | Complete only when `partial` is false, no URL was skipped at the depth limit, and every page of the run is fetched and either 2xx with links collected or gone (404/410). The M4.6 test expectation "resolved by `links_removed`" in a run with a failed page and a 500 page was the defect itself and now reads `link_coverage_incomplete` |

The stored display columns are recomputed with `ALTER COLUMN … SET EXPRESSION` (one rewrite per table, no trigger,
no original value changed). On the benchmark seed (same machine, same day): migration 34.1 s end to end, findings
rewrite 25.2 s (the same rewrite with the `ba66e7c` functions: 21.6 s, so text masking costs ~0.06 ms more per
finding; a fast path skips text without `/` or `?`), pages 0.16 s, link checks 0.09 s; findings 82.1 → 73.6 MB (the
rewrite also drops the seed's dead tuples). No unmasked query value remains in any findings display column. Reads
unchanged (geometric mean of 57 p50 ratios 0.98); comparison 300 × 300 2,059 → 2,158 ms p50, p95 2,468 → 2,287 ms
(the machine was ~35% slower than for the measurements above; within run-to-run noise). The test JWT fixture is now
generated at test time from random claims (`alg: none`, never signed), so the repository holds no token-shaped literal
and no published sample token; the secret scanner is unchanged.

### 15.10 Phase 4.8 as built (historical comparison)

Plan and deviations: `docs/architecture/m4-8-comparison-plan.md`; measurements and tests: `docs/DEVELOPMENT_STATUS.md`.

**M4.8a, data layer** (`20261216090000_audit_compare_v2.sql`). `audit_compare(project, base_run, run, filters, cursor,
limit, sort)` keeps every classification of §15.8/§15.9 and adds: `MATERIALIZED` pairing (evaluated once per row;
2.1× faster at 300 × 300); filters `q`, `source` (`website` / `limitations`, by either run's attribution),
`fingerprint`; sorts `class` (default), `severity`, `title`, each `(sort_a, sort_b, title, fingerprint)` in `ORDER BY`
and keyset alike, bound into the cursor; per item `base_page_id`, `page_id`, `other_page_id`, both evidence levels;
counts `matched_by_class` and `matched_by_source` (disjunctive, like the Issues facets); `runs.*.scope` and
`engine_version`. `audit_history` adds engine version, manifest source, skipped pages and skip reasons, null when not
recorded. Comparisons stay computed on request: no snapshot table, materialized view or worker (warm p95 under
1.5 s at the 300-page cap). The full-result equivalence of v1 and v2 is checked by
`scripts/bench/audit-compare-equivalence.sql`; timings by `scripts/bench/audit-compare-bench.mjs`.

**M4.8b, comparison screen.** `/audit/compare?base=&current=` belongs to Analysis History (no module, no tab). The pair
is URL state; the default pair (latest finished run and its previous finished run of the same scope) is written to
the URL, an explicit pair is never replaced (unknown, reversed, incompatible or partnerless pairs are explained with
recovery actions). The screen shows both runs' facts (dates, scope, pages fetched / not fetched / skipped with
reasons, partial flag, engine version, manifest source; "not recorded" instead of 0), the comparison's coverage and
the seven class counts. No improvement percentage, score or chart.

**M4.8c, explorer.** Source (website findings by default; limitations one switch away, their count always shown),
search, sort, class / severity / category filters, all in the URL and all applied by `audit_compare` to the whole
comparison; exact totals; cursor pages of 25. The overview and the explorer's first page are one request.

**M4.8d, detail.** `?item=<fingerprint>` opens one compared finding: both runs' states and rule versions, the server's
basis or reason in words (never inferred), the next step, both stored findings with links into each run, and the
other run's observation of the page (superseded: the current failure apart from the previous one). An item not on a
loaded page is fetched with the `fingerprint` filter. Cache keys carry project, engine, both runs and every input;
trends stay deferred.

### 15.11 Phase 4.9 as built (real-world validation, local full-site workflow)

**Local full-site switch.** `start-analysis` accepts `{ projectId, scope?: 'homepage' | 'site' }` (zod, strict).
`scope: 'site'` is honoured only when `ANALYSIS_SITE_SCOPE=local` **and** `SUPABASE_URL` is a local stack host
(`kong`, `localhost`, `127.0.0.1`, `host.docker.internal`); otherwise `403 SITE_ANALYSIS_DISABLED` before anything is
created. Role, verified ownership, business context and every limit still apply (`AL003` maps to `429
USAGE_LIMIT_REACHED`). The Website Audit offers "Analyse full site" only in a build with `VITE_SITE_ANALYSIS=local`;
the button is an offer, the server decides. Both switches are off by default, so hosted and public behaviour is
unchanged. Setup: `docs/testing/live-site-workflow.md`.

**Actual Firecrawl results** (team site `mafazstudios.netlify.app`, 2026-12-05, 10 requests, 10 credits billed). The
opt-in Playwright test `tests/e2e/live/site-workflow.spec.ts` went from onboarding through verification (real
`verify-site` check of the live meta tag), business context, the homepage run, two full-site runs, all six tabs and
the comparison, through the normal UI (1.4 min). Runs: homepage 1 page / 1 request / 3 s; site 4 pages / 4 requests /
23 s; site 4 pages / 5 requests / 31 s (`/contact` failed once with `FIRECRAWL_UPSTREAM_ERROR`, retried successfully).
robots.txt `found` (allow all), no sitemap (404, `sitemap_urls_found = 0`), 4 URLs discovered from links (the
site's whole public page set, under the 10-page cap). Compared field by field with the live source HTML: titles,
description lengths (97/67/70/80), `lang`, one H1 per page, no canonical, no robots meta, no JSON-LD, 4 internal
links per page, 1 external link on the homepage, 3 internal inlinks per page, word counts: all match. Findings: 7
(`canonical.missing` × 4, `content.thin` × 3 for 35–65 words); no other finding expected or raised. Comparison of the
two site runs: 7 persistent. Isolation on this real data: a member of another organization gets `not_found` from the
audit RPCs and 0 rows from the table; members are refused the original `url` column.

**Fixture results** (local fake of `/v2/scrape` replaying the recorded M4.0 responses, zero credits; page cap 3):
baseline run, then controlled changes (home gains a canonical, `/services` loses its title, `/work` answers 404).
`audit_compare`: `metadata.title.missing` new, `availability.not_found` new, home `canonical.missing` resolved,
`/services` findings persistent, `/work` findings not reassessed (`page_not_2xx`). Retry (first request per URL
answers 500): the page succeeds on the second attempt; the retries spend the run's 3-request reservation, so the
remaining pages are skipped with reason `budget` and the run ends `partial`. Cancellation during an in-flight
request: `RUN_CANCELLED`, the request is accounted, the reservation released. HTTP 402: `FIRECRAWL_CREDITS_EXHAUSTED`,
run failed, usage recorded. Request budget: `AL002`; daily site runs: `AL003`; page cap: `partial = true`.

**Edge runtime, local only** (`supabase-edge-runtime-1.79.1`, Deno 2.1.4; real `extractHtml` on the same document
as rendered and source HTML, two parses per request):

| Input | Size (both) | Wall ms | Heap MB before → after | Outcome |
|---|---|---|---|---|
| Live homepage | 88 K chars | 20–144 | 9 → 11 | parsed, 380 words, 5 links |
| 60k paragraphs | 1.3 M | 1,208–1,439 | 9 → 38 | parsed |
| Linear text near 2 MB | 4.0 M | 1,250 | 9 → 57 | parsed, text capped at 200,000 words |
| 20k links | 1.3 M | 981 | 12 → 28 | parsed, links capped at 500 |
| 100k nested divs | 1.0 M | 439 | 27 → 49 | parsed (depth-guarded, no text) |
| Reconstruction bomb 30 KB | 43 K | 462 | 9 → 68 | `too_complex` (refused by the budget) |
| 500 JSON-LD blocks | 150 K | 36 | 60 → 62 | parsed |

The three ~1 s cases log "CPU time soft limit reached … early termination" in the local runtime: the request
completes and the isolate is retired afterwards. The same event occurred once in the Inngest worker during the
second live site run; the run completed correctly. Hosted Edge Functions have their own CPU and memory limits
(not measured): **hosted validation needs a deployment and remains an open release gate.** Local results do not
establish hosted safety.

**Not done in 4.9.** The deliberate-defect validation site of §14 (about 12 pages) was not published: that needs a
new hosted site and approval. Rule coverage for those defects rests on unit, pgTAP and fixture tests; the real-site
run covered only the defects the team site actually has.

## 16. Acceptance criteria

- A site run of the validation site discovers URLs from robots.txt, sitemaps and links within scope; respects
  robots.txt and the page limit; stores one page row per fetched URL and one frontier row per discovered URL with
  its decision.
- Every expected finding from §14 appears with evidence; no finding appears that the expected list does not
  explain, or each is investigated.
- Firecrawl usage rows equal the number of scrapes; retries never add a second row for the same page.
- Budgets refuse a run on the server when exhausted, and stop a running crawl at the limit with `partial = true`.
- One organization cannot read another's crawl URLs, pages, links, checks, structured data, findings, summaries or
  usage (pgTAP).
- The Issues and Pages views filter, search, sort and paginate on the server; no client-side cap remains for site runs.
- Comparison of two runs shows new, resolved and persisting findings matching the stored rows.
- Homepage runs from M2/M3 still display correctly.
- Lint, typecheck, unit, pgTAP, E2E (3 viewports) and build pass; a human has read the diff.

## 17. Known limitations and risks

Cannot be done reliably with the current tools:
- **Google indexing status**: needs Search Console (planned with measured data). M4 reports technical signals only.
- **External link status**: fetching third-party hosts conflicts with "crawl only verified domains". Not checked
  unless you approve a separate, narrower policy (for example a single `HEAD` per external URL, no body).
- **Page speed / Core Web Vitals**: no data source without a new API.
- **Response headers and redirect chains as Firecrawl saw them**: taken from our own fetch, which may differ from
  Firecrawl's rendered fetch (geo, bot handling). Shown as separate observations.
- **JavaScript-only links** that appear after interaction are not discovered.
- **AI visibility**: not measured in M4 and not implied anywhere in the UI.

Risks: Firecrawl response fields or credits for `rawHtml` differ from docs (spike first); sites that block bots
yield failed pages (shown honestly); duplicate-content thresholds need tuning on real sites; the larger link graph
needs a retention policy before limits rise above 500 pages.

## 18. Foundation for later modules

Module numbers for M5–M10 to be confirmed; this is what each future module can reuse:

| Module | Reuses |
|---|---|
| SEO Intelligence | Pages, indexability signals, canonical, link graph, findings and comparison; adds measured Search Console data, shown separately |
| AEO Intelligence | Headings, structured data types, content fingerprints, FAQ/HowTo detection over stored fields |
| GEO / AI Visibility | Page inventory and entity/structured data as input; measurements stay separate and labelled "Estimate" with provider, model, prompt, date and sample count |
| Competitor Intelligence | Same crawler on competitor domains only after a separate approval of the "verified domains only" rule |
| Content Intelligence | Word counts, headings, duplicates, thin content, internal link equity |
| Action Plan | Findings with fingerprints and evidence become proposed tasks; approval and verification flow from `CLAUDE.md` |
