# 0003 — Website Audit reads persisted analysis data directly

Date: 2026-11-29. Status: accepted.

## Decision

- The Website Audit (`/app/p/:projectId/audit[/:tab]`, tabs `overview`, `issues`, `pages`, `history`) reads
  `analysis_runs`, `analysis_pages` and `analysis_findings` through the existing RLS-protected browser client.
  No new tables, Edge Functions or migrations.
- Every audit query filters by `project_id` as well as the run, so a run ID from another project in the URL
  returns nothing; RLS separately limits rows to the user's organizations.
- Findings are fetched with their page in one request (`analysis_pages!inner(url,final_url)`); counts per
  page and severity are derived in the browser. No N+1 requests.
- Reads are bounded: 1000 findings and 500 pages per run, 20 runs per history page (keyset on `created_at`).
  When a run exceeds a bound the UI says so. Filtering, search, sorting and paging happen in the browser.
- Results of a finished run are immutable and cached per (project, run); run lists are always re-read.
- URL state: tab in the path; `run`, `finding`, `page`, `q`, `severity`, `category`, `sort`, `p` in the query.
- "Why it matters" text lives in `src/features/audit/ruleCatalog.ts`; a test fails if it drifts from the rule
  IDs in `supabase/functions/_shared/analysis/rules.ts`. Recommendations come from the stored finding.

## Consequences and M4 path

- Homepage runs fit far inside the bounds. For full-site crawls (M4) move filtering, search and sorting to the
  database: add a `severity_rank` generated column (severity text does not sort correctly), indexes on
  `(run_id, severity_rank)` and `(run_id, category)`, keyset pagination for findings and pages, and
  aggregate counts per run (`count(*) group by severity, category`) instead of client-side aggregation.
