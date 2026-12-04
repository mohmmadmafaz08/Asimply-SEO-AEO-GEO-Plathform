# 0005 — Audit read boundaries: column allowlists, masked display columns, explicit grants

Date: 2026-12-04. Status: accepted (M4.6.1 approval). Supersedes the "display minimization, not a boundary" note of
M4.6 (architecture §15.8).

## Context

Until M4.6 the browser role `authenticated` had table-level `SELECT` on 22 public tables, inherited from Supabase's
default privileges. RLS limited every read to the member's own organization, but within it any member (viewers
included) could read through PostgREST, directly or as embedded relationships, filters or sort keys:

- original URLs with their query strings (`analysis_pages.url`, `normalized_url`, `final_url`, `canonical_url`,
  `redirect_chain`, `hreflang`, `social`, `head_source`; `analysis_page_links.to_url`, `anchor_text`;
  `analysis_url_checks.url`, `final_url`, `observations`; `analysis_crawl_urls.url`, `normalized_url`);
- finding text and evidence as stored (`analysis_findings.description`, `recommendation`, `evidence`);
- worker lease tokens (`analysis_url_checks.lease_key`, `analysis_crawl_urls.lease_key`), stored robots files,
  crawl configurations, provider usage rows and budget reservations;
- `projects.verification_token` and `projects.business_context`. A 2026-11-24 migration revoked
  `SELECT (verification_token)` at column level, but a table-level grant overrides column revokes, so the revoke had
  no effect. Reproduced on an M4.6 database: `has_column_privilege('authenticated', 'projects',
  'verification_token', 'SELECT')` was true.

The RPC-level redaction of M4.6 therefore minimized display only.

## Decision

1. **Column allowlists, no definer code.** Table-level `SELECT` is revoked from `anon` and `authenticated` on every
   analysis table and on `projects`. Then explicit column lists are granted (never "all except"). Internal crawl
   tables (`analysis_crawl_robots`, `analysis_crawl_configs`, `analysis_page_images`, `analysis_entity_observations`,
   `analysis_page_questions`, `analysis_page_headings`, `analysis_structured_data`, `provider_usage`,
   `crawl_budget_reservations`) are not readable by browser roles at all. The read RPCs stay `security invoker`
   under RLS, which remains the tenant boundary. No `security definer` function and no new role is added:
   owner-privileged views or definer functions would bypass RLS. With the originals unreadable, an invoker RPC that
   referenced one would fail with `42501`, so it cannot return one by mistake.
2. **Masked display columns at write time.** Stored generated columns hold what members may see:
   `url_display`, `final_url_display`, `canonical_url_display`, `redirect_chain_display` (pages), `url_display`,
   `final_url_display`, `observation_count` (link checks), `description_display`, `recommendation_display`,
   `evidence_display` (findings). The originals stay in place for the worker, matching and fingerprints
   (`service_role`). The masking functions are not executable by browser roles. M4.7a (migration
   `20261212090000`, decision 3 of the dashboard plan) adds `hreflang_display` (at most 200 alternates; each `href`
   masked like any URL, a language code that does not match `xx[-yyyy…]` or `x-default` becomes `***`) and
   `structured_data_types_display` (at most 50 names; a name that is not schema.org-like, `^[A-Za-z][A-Za-z0-9_-]{0,63}$`,
   becomes `***`). The raw `hreflang` and `structured_data_types` stay unreadable. The M4.7 corrections (migration
   `20261213090000`) replace the type pattern with a maintained allowlist of schema.org names: other names are not
   shown at all, only counted (`structured_data_types_unrecognized`); hreflang codes are checked as the extractor checks
   them, each masked `href` is capped at 300 characters, and `audit_page` returns at most 50 alternates with the stored
   total and the number of rejected declarations. Evidence levels are derived in the invoker RPCs from the reference
   table `audit_internal.rule_levels` (column-granted to `authenticated`, RLS read policy, not exposed by PostgREST),
   the attribution and the observation count in `evidence_display`; `audit_internal.rule_evidence` and`rule_levels`are
   the only `audit_internal` tables browser roles can read (inventory test).
3. **Strict masking.** Every query value becomes `***`, whatever the parameter name (numeric values, "harmless"
   names, repeated and encoded names, nested URLs). Valueless, unnamed and malformed parameters become `***` entirely.
   Credentials and fragments are removed. Path segments that look like secrets become `***` (e-mail addresses,
   including encoded, double-encoded and full-width `@`; JWT-shaped values, hex of 32+ characters, UUIDs, digit runs
   of 12+, token-like runs of 20+ characters, random-case tokens of 20+ characters, grouped keys such as
   `AB12-CD34-EF56`, matrix parameters such as `;jsessionid=`). Segments are never percent-decoded, so a malformed
   encoding cannot fail. Every URL and relative reference (`/…`, `./…`, `../…`, `name?query`) inside free text and
   JSON (values and object keys, at any depth) is masked the same way, in one pass; JSON deeper than 8 levels becomes
   `"[omitted]"`; display strings are capped at 2,048 characters. Search and URL sorting use the masked form only.
   (Encoded `@`, grouped keys, random-case tokens and relative references were added by the final M4.6.1 safeguards,
   migration `20261211090000`.)
4. **Derived keys for comparisons.** `url_key_hash`, `canonical_hash`, `hreflang_hashes` and `own_http_status`
   (pages) let the comparison run as an invoker without reading any original URL.
5. **Explicit grants from now on.** Supabase's defaults grant `ALL` on new `public` tables and sequences and
   `EXECUTE` on new functions to `anon` and `authenticated`, and `EXECUTE` on every new function to `PUBLIC`. For the
   migration role (`postgres`) these defaults are revoked, in `public` for tables, sequences and functions and
   globally for function `EXECUTE` to `PUBLIC`. Every new object is therefore private until its migration grants
   access. A pgTAP inventory (`supabase/tests/audit_privileges_test.sql`) pins the exact readable columns, writable
   tables and executable functions of the browser roles, and fails on any new exposure.

## Permission pattern for future migrations (required)

- Create the table, enable and force RLS, add policies.
- `grant select (<explicit columns>) on <table> to authenticated;` only for columns the browser needs. Never a
  table-level `grant select`, never `grant all`.
- Writes from the browser only where the product needs them (organizations and the creator's membership, projects,
  business contexts today),
  as column-level `insert`/`update` grants under RLS. Worker writes go through `service_role`.
- Functions: `revoke all ... from public, anon, authenticated;` then `grant execute ... to` exactly the roles
  that call them. No `security definer` for reads.
- Add the new columns or functions to the expected inventory in `audit_privileges_test.sql` in the same change.
- A function created by a migration is no longer executable by `PUBLIC`. Extensions created later by `postgres`
  are affected too: grant their functions explicitly if browser roles need them.

## Verification data

- `projects.verification_token` is no longer readable by members. They never needed it back: `create-verification`
  returns the token to the member who requests it, and the app reads only `projectColumns`
  (`src/lib/api/workspaceDataSchema.ts`). `site_verifications.token` was already excluded.
- `verification_audit_log` stays readable (column allowlist since 2026-11-24): `details` holds only the method, a
  failure message generated by `verify-site`'s ownership check (at most 500 characters) or nothing. The members
  of the organization need this history; no further restriction is needed. `site_verifications.last_error` holds
  the same messages.

## Residual risks (accepted for M4.6.1)

- **Readable deterministic hashes.** Members can read `url_hash`, `url_key_hash`, `canonical_hash`,
  `hreflang_hashes`, `to_url_hash`, `fingerprint` and hash-based `subject` values. The invoker comparison and link
  queries need them. They are sha256 of the URL (or of rule, URL and subject), **not anonymization or encryption**:
  a low-entropy URL can be guessed and checked against a stored hash. The RPC responses return none of them except
  the finding fingerprint (hex), which serves as the comparison's row key and cursor. `audit_page_inlinks` (M4.7a)
  matches on `to_url_hash` inside the invoker function and returns only masked page URLs, titles, statuses and
  occurrence counts. `audit_link_target` (M4.7e) returns one checked target as the same projection as an
  `audit_link_targets` item (masked `url_display` / `final_url_display`, outcome, error code, status, request and
  observation counts, referring-page count); never the observations, original URLs or hashes. Security invoker,
  `not_found` for another tenant's run or an unknown id, executable by `authenticated` and `service_role` only.
- **Heuristic path masking.** A secret in an ordinary-looking path segment (a short token under 20 characters, a
  lowercase word-like token), or in page text (titles, headings, meta descriptions are shown as published), is not
  detected. Text masking covers URLs and relative references only: a bare token, e-mail address or JWT in free text
  is shown as stored. Arbitrary website content and URL paths are not claimed to be secret-free. Over-masking is
  accepted in the other direction (a CamelCase path with very short words, `mp3-h264-x265`, `what?yes` in prose).
- **Statistics.** `pg_stats` is filtered by column privileges (tested); the owner still sees statistics.
- **`supabase_admin` defaults** still grant browser roles access to objects that role creates in `public`. Only
  platform tooling creates objects as `supabase_admin`, and the inventory test fails if such an object appears.
- `projects.normalized_url` (the site address the member entered) stays readable.

## Consequences

- Writes cost more: masking runs in PL/pgSQL per row (about 0.29 ms per finding row; a 64,860-finding seed took
  59.6 s instead of 40.6 s). Findings storage grows by 11% (upgrade, rewritten table) to 22% (fresh inserts) on the
  benchmark seed; the database as a whole by 2–5%.
- Upgrading an existing database rewrites the three tables once (19 s for 64,860 findings locally).
- Changing a masking function never updates stored values by itself: the migration that changes it must recompute
  the display columns (`ALTER COLUMN … SET EXPRESSION` with the same expression; one rewrite per table, as in
  `20261211090000`, 25 s for 64,860 findings).
- Reads are unchanged within noise (architecture §15.9).
