# Asimply: engineering rules

These rules apply to every AI coding assistant working in this repo (GitHub Copilot, Claude Code, others) and to humans.

## Read first (source of truth)

1. `docs/DEVELOPMENT_STATUS.md`: current milestone, latest commits, test results, pending approvals, next step. Update it after every milestone and before ending a major session. Never put credentials in it.
2. `docs/architecture/m4-full-site-crawl.md`: M4 crawl and website-intelligence architecture, phase plan (§15) and acceptance criteria (§16).
3. `docs/adr/`: decisions, especially `0004-separate-clerk-instances.md` (auth isolation, pre-launch gates).
4. `docs/testing/`: authenticated E2E on the isolated local stack, database tests.
5. `docs/runbook/inngest-setup.md`: Inngest setup.
6. `DESIGN.md`: the design system. Read it before any frontend change.

Verify claims in these documents against `git log` and the working tree before relying on them.

## Product

Asimply AI is a B2B SaaS that helps businesses improve visibility in traditional search (SEO), answer engines (AEO) and AI-generated answers (GEO). It analyses a verified website, proposes a ranked optimization plan, applies approved changes (WordPress first), verifies them, and reports results. The product name must stay configurable in `src/lib/config.ts`.

## Current status

- See `docs/DEVELOPMENT_STATUS.md`. M1–M9 are built for local development (M9 is the latest; no later milestone is
  started). M1–M4 in detail: M4 is complete for local development (M4.9 real-world
  validation, architecture §15.11) but not production-ready (open release gates are listed in the status document).
- M5 SEO Intelligence (Google Search Console) is built for local development and validated with fixtures only:
  `docs/architecture/m5-seo-intelligence.md`, ADR 0006. Never describe fixture tests as proof of the live Google
  integration.
  - Google refresh tokens, nonces, granted scopes and OAuth states are `service_role` only. Never add a column
    grant or RPC that exposes them.
  - SEO writes go through service-role functions, except saved keywords, which editors insert, delete and whose
    tags they change.
  - pgTAP runs beside real development data: every assertion that reads as `service_role` (no RLS) must filter by
    the test's own project or organization.
  - Bump the engine version (now `seo-v3`, `intent-v1`, `content-v2`, `ideas-v1`) whenever a rule or threshold changes.
  - Keyword ideas come from the business context. Never merge them with measured queries or add volume, difficulty, cost
    or ranking figures.
  - The DataForSEO part of `docs/architecture/m5-brief.md` waits for an account and a spend cap.
- M5 AI Intelligence (`docs/architecture/m5-ai-intelligence.md`, ADR 0007) is built for local development only, using
  the Gemini free tier.
  - The free tier may send only the owner's authorized demonstration project, through three server gates:
    `AI_ALLOW_UNPAID_PROVIDER=local`, a local `SUPABASE_URL`, and an `ai_project_authorizations` row. Never add a
    paid tier, an automatic fallback, or an authorization row for another project without explicit approval.
  - Daily limits (10 per project, 20 per organization, retries included) are enforced in Postgres. Do not raise them
    to finish a test.
  - Every AI answer is validated on the server (`_shared/ai/validate.ts`, `claims.ts`). Bump `PROMPT_VERSION` on any
    prompt, output schema or validation change.
  - AI tables and functions are `service_role` only; browsers go through `seo-ai`. No AI feature writes to a website.
  - Live AI calls go to Google and count against the limits: run them only on explicit user action or approval.
- M6 WordPress integration and action engine (`docs/architecture/m6-wordpress-action-engine.md` §11–§12, ADR 0009)
  is built for local development, validated only against the Docker sites in `docs/testing/wordpress-local.md`.
  - Never connect or write to a real WordPress site without the user's explicit approval for that site.
  - Only SEO title and meta description are written, through the Asimply Connector's compare-and-swap with a durable
    operation key. Never add a write path that skips `wp_claim_write` (approval digest and role re-check) or the
    before-value hash; never mark an uncertain write failed; never overwrite or roll back over a human edit.
  - `wp_connections`, `seo_task_executions`, `wp_write_operations` and the `wp_*`/`seo_action_*` functions are
    `service_role` only; `seo_task_events` is append-only. Transitions live in `ai_internal.action_transition_allowed`.
  - Plain HTTP and private addresses are allowed only with `WORDPRESS_LOCAL_TEST=local` on a local stack
    (`npm run dev:backend -- --wordpress-local`).
- M7 Search Console monitoring (`docs/architecture/m7-search-monitoring.md`, ADR 0010) is built for local development.
  Detection and the alert lifecycle are validated on the synthetic organization in `docs/testing/monitoring-local.md`;
  the only real property has no traffic.
  - Rules are deterministic (`monitor-v1`, `_shared/seo/monitoring/`). Bump `MONITOR_RULE_VERSION` on any rule,
    default, window or severity change. Never evaluate incomplete periods or treat missing days as zero.
  - Never attribute a cause to an alert, in code, copy or AI output; evidence and explanations stay separate.
  - Monitoring tables and writer functions are `service_role` only. Members read through the `seo_monitoring_status`,
    `seo_events`, `seo_event` and `seo_monitored` RPCs (masked evidence); `seo_performance_event_history` is append-only.
  - Alert tasks are manual `seo_tasks` (source `performance_event`); monitoring never changes a website.
  - Store evaluations only through `seo_store_monitoring` with a generation from `seo_monitoring_begin`, taken before
    the inputs load; never bypass its stale check. Manual re-evaluation claims `seo_monitoring_reserve`.
  - The hourly scheduler syncs every due project with an active connection, which calls Google Search Console.
- M8 Google algorithm updates (`docs/architecture/m8-algorithm-updates.md`, ADR 0011) is built for local development.
  Directional results are validated on the synthetic organization in `docs/testing/algorithm-updates-local.md`;
  the real property has too little data and is assessed as insufficient data.
  - The only update source is Google's Search Status Dashboard feed. Never add, edit or seed an announcement by hand,
    and never list industry speculation. `search_updates` is global and must never hold tenant data.
  - Impact rules are deterministic (`impact-v2`, `_shared/seo/updates/impact/`). Bump `IMPACT_ENGINE_VERSION`
    on any window, threshold, class or recovery rule change. Never evaluate incomplete windows, never treat
    missing days as zero, and never score. New audit findings come only from `audit_compare` (same scope), never from a
    raw fingerprint difference.
  - Never attribute a cause to an update, in code, copy or AI output. Competitors, backlinks, penalties and ranking
    factors are listed as not measured. Never call a site "recovered".
  - Store assessments only through `seo_store_update_assessments` with a generation from `seo_monitoring_begin`.
    Manual assessments claim `seo_impact_reserve`. Ingestion holds the `search_updates_sync_begin` lease.
  - Recovery items become ordinary `seo_tasks` (source `algorithm_update`). Only M6 title and meta description
    items are executable. Nothing changes a website automatically.
  - The AI Recovery Advisor is `seo-ai` kind `recovery`, `PROMPT_VERSION` `ai-v5`, under the same gates and
    limits as M5.
- M9 Competitor Intelligence (`docs/architecture/m9-competitor-intelligence.md`, ADR 0012) is built for local development.
  Validated on synthetic `.example` websites and on three real public websites (`docs/testing/competitors-local.md`).
  - Reading competitors is the only exception to "crawl only verified domains": at most five websites a person confirmed,
    the homepage plus ten sitemap pages each, robots.txt followed, limits in `_shared/competitors/limits.ts`. On only with
    `COMPETITOR_ANALYSIS=local` on a local stack. Never widen it, and never let a competitor gain verification, ownership
    or a write path.
  - Never show or estimate a competitor's traffic, rankings, volume, difficulty, backlinks, authority or revenue. Never
    propose a competitor that the user did not enter. "Not seen" is never "missing", and a page that was not read again is
    never "removed".
  - Bump `COMPETITOR_CRAWLER_VERSION` (`competitor-v3`) on selection, limit or extraction changes, and the comparison
    engine version (`compete-v2`) on rule changes.
  - Keep each crawl step small (one page): Edge Functions have about two seconds of CPU.
  - Competitor changes are context in alerts and update investigations, never a cause. Opportunities become ordinary
    `seo_tasks` (source `competitor`). Store comparisons only through `competitor_report_store` with a generation.
- Full-site analysis is off by default. It runs only on a local stack with `ANALYSIS_SITE_SCOPE=local` (functions)
  and `VITE_SITE_ANALYSIS=local` (build); the server check in `start-analysis` is the gate, never the button. Do not
  enable it for hosted environments without approval. Real-provider runs (`tests/e2e/live/`, opt-in) spend
  Firecrawl credits: only within an approved budget.
- Comparisons are computed on request by `audit_compare` (no snapshot tables or materialized views; warm p95 budget
  1.5 s at the 300-page cap). Keep the comparison query's `paired` CTE `MATERIALIZED` (otherwise reassessment runs
  about three times per unmatched finding), and bump `COMPARISON_ENGINE` (`src/features/audit/useComparison.ts`)
  whenever a migration changes how findings are classified.
- Website Audit data is read only through the server-side `public.audit_*` RPCs (M4.6: security invoker under RLS,
  bounded cursor pages, exact counts). Do not add browser-side bulk reads of findings or pages, and do not add
  `security definer` read functions.
- Read boundaries (M4.6.1, `docs/adr/0005-audit-read-boundaries.md`): browser roles read explicit column allowlists
  only. Original URLs, evidence, link targets, tokens and provider data are readable by `service_role` alone;
  members see masked `*_display` columns. Masking is heuristic for paths and page text: never call it a guarantee
  that content is secret-free. URL hashes readable by members are not anonymization. Display columns are stored:
  a migration that changes a masking function must also recompute them (`ALTER COLUMN … SET EXPRESSION`).
- Local development only. No production deployment, hosted migrations, Edge Function deploys or pushes without explicit approval.
- Until a feature has a real backend, its screen shows an honest empty or "not configured" state.

## Stack (as built)

- Frontend: React 19 + Vite + react-router, TypeScript (strict), Tailwind CSS, shadcn/ui-style components, Recharts, TanStack Query
- Auth: Clerk (development instance; production isolation per ADR 0004 before launch)
- Supabase: Postgres with Row Level Security, Edge Functions (Deno) in `supabase/functions/`
- Inngest for background orchestration (worker in `supabase/functions/inngest`)
- Firecrawl `/v2/scrape` for rendered pages; own SSRF-safe fetcher for robots.txt, sitemaps and source HTML
- parse5 (HTML), robots-parser, fast-xml-parser (exact pinned versions)
- Node test runner via tsx (unit), pgTAP via `supabase test db` (database), Playwright (end to end)
- Planned, not added yet: Sentry, Langfuse, Upstash, Resend, Razorpay
- Do not add other frameworks, services or large dependencies without asking.

## Product rules (never break)

- No fake metrics, fake scores, fake charts, fake AI results or simulated integrations.
- Every data screen supports: loading, empty, error, not-configured and populated states.
- Mock data lives only in `src/demo`, is never imported by app code, and is excluded from production builds.
- Show an integration as "connected" only when a real connection test succeeded.
- A task is "verified" only after re-fetching the live page and confirming the change. Otherwise it is "applied, not verified".
- Measured data (Search Console, GA4, Bing, crawl results) is always shown separately from estimated data (AI visibility tests).
- Estimated AI-visibility results show date, provider, model, prompt and sample count, and carry an "Estimate" label.
- Never write copy that promises rankings, AI citations, featured snippets or customer growth.
- Never claim schema markup guarantees featured snippets or AI citations.

## Security rules (never break)

- Authorization, plan limits and approvals are enforced on the server. The UI may hide controls, but it is never the only check.
- Every table has Row Level Security and a test proving one organization cannot read or write another's data.
- Grants are explicit (ADR 0005). New tables, sequences and functions created by migrations are private by default.
  Grant browser roles only `select (<listed columns>)`, never table-level `select` or `all` (a table-level grant
  overrides any column revoke). For functions: `revoke all ... from public, anon, authenticated`, then
  `grant execute` to the exact roles. Add every new browser-visible column or function to the inventory in
  `supabase/tests/audit_privileges_test.sql` in the same change.
- The Supabase service role key is server-only. It must never reach client code or logs.
- Secrets live only in environment variables (`.env.local`, git-ignored; hosting secret store in production). Never commit or paste secrets.
- Validate all external input and all AI output with zod before using it.
- Encrypt integration credentials (WordPress application passwords, OAuth tokens) with AES-256-GCM. The key is stored outside the database. Use a unique nonce per record.
- Do not log passwords, tokens or full page content. Scrub sensitive data from Sentry events.
- Crawler safety (SSRF):
  - allow only http and https
  - resolve the hostname and block private, loopback, link-local and reserved ranges (IPv4 and IPv6), including 169.254.169.254
  - connect to the validated IP to prevent DNS rebinding
  - follow redirects manually with a cap, and re-validate every hop
  - cap response size, time, depth and page count
  - crawl only domains the organization has verified (one narrow exception: competitor public pages, ADR 0012)
  - respect robots.txt and rate-limit per domain
- Always require explicit approval for: canonical changes, robots.txt changes, indexing changes, major page rewrites and new article publishing.
- Deleting pages or content is never automated.
- The AI proposes; deterministic server code executes. Never let AI output run as code or trigger changes directly.

## Data protection (never break)

The local database holds real development data (organizations, verified projects, Google connections, audits) that
cannot be recreated without re-verification, OAuth reconnects and paid crawls. On 2026-12-07 a raw
`supabase db reset --local` destroyed all of it; nothing was recoverable.

- Never reset, truncate, drop or destructively modify persistent development or hosted data without the user's
  explicit authorization for that specific action. Approval for one reset does not cover the next.
- Back up first: `npm run db:local -- backup` (full dump into git-ignored `backups/local/`, then restored into the
  throwaway database `asimply_restore_check` and compared table by table; the active database is never touched).
- Reset only through `npm run db:local -- reset --backup <id> --user-approved [--then-restore]`. It refuses unless the
  backup is verified, under 30 minutes old and the data has not changed since. Pass `--user-approved` only after the
  user approved this reset in the conversation.
- Never run raw `supabase db reset`, `supabase stop --no-backup`, `docker volume rm|prune` or `drop database postgres`.
  A Claude Code hook (`.claude/settings.json`, `scripts/guard-db-commands.mjs`) blocks them; do not disable or work
  around it.
- Apply new migrations with `supabase migration up --local`, which keeps data. Prove migrations from empty only with
  the guarded reset.
- Restore with `npm run db:local -- restore <id> --confirm-replace-local-data` (takes a verified pre-restore backup
  first). `npm run db:local -- rehearse <id>` proves the restore procedure on the throwaway database.
- Tests stay separate from development data: pgTAP runs in rolled-back transactions; HTTP probes create and delete
  only their own random organizations; the E2E loader replaces only the snapshot organization and refuses if a real
  member or a Google connection is in it. Keep the development workspace in its own organization, never the E2E one.
- Backups contain real data and encrypted credentials: keep them on this machine; never commit, upload or paste them.
- Hosted databases: read-only queries only (`--read-only`); any write, push or deploy needs explicit approval.

## Workflow rules

- Plan before coding. List the files to change, tables affected, risks and tests, then wait for approval.
- One feature per change. Keep changes small enough to review in one sitting.
- Schema changes only through new migration files in `supabase/migrations`. Never edit an old migration or change the schema by hand on staging or production.
- For the crawler, RLS, encryption and approval logic: write failing tests first, then the implementation.
- Before saying a task is done, run lint, typecheck, tests and build, and report the results honestly. If something fails, say so.
- Do not add features, dependencies, abstractions or config that were not requested.
- Do not leave mock data, placeholder TODO stubs, commented-out code or `console.log` in production code.
- When unsure about a requirement, ask instead of guessing.
- Update docs or add a short decision record in `docs/adr/` when a design decision changes.

## Code conventions

- TypeScript strict mode. No `any`. Prefer explicit types at module boundaries.
- Route files in `src/app` are thin: validate input, call a function in `src/server` or `src/features`, return the result.
- Backend-only code lives in `src/server` and imports `server-only`. Client components never import it.
- Feature code lives in `src/features/<feature>` (components, hooks, schemas, server actions).
- All data access goes through typed functions or hooks. Components do not call arbitrary URLs.
- Keep files small (about 200 lines) and functions short (about 50). One concern per module. Remove duplicates instead of adding variants.
- Generate database types from the schema (`supabase gen types`). Do not hand-write types that duplicate it.
- Background jobs are idempotent, have timeouts and bounded retries, and show failure in the UI.
- All AI calls go through one provider adapter, log cost and tokens, request structured output, and respect the organization's AI budget.
- Use accessible markup: semantic HTML, keyboard support, visible focus, WCAG AA contrast.

## Design system (`DESIGN.md`, ADR 0008)

- Build screens from `src/components/ui`, `shared` and `layout`. Extend a component there instead of restyling it locally.
- Use token utilities only (`bg-surface`, `text-secondary`, `border-line`). No hex values, Tailwind palette colours or
  `text-[..px]`; `tests/design-tokens.test.ts` rejects them.
- Change colours, radii and shadows in `design/asimplyTheme.ts`, then run `npm run theme:build`. Never edit
  `src/styles/theme.css`.
- Astryx (`@astryxdesign/*`) provides the theme at build time only. Do not import its components or add a second
  component or chart library.
- Add each new route to the design review specs, and look at it in light, dark and at 390 px.

## Task status model

Tasks move through: suggested, awaiting approval, approved, in progress, applied, verified, failed, rejected, rolled back. Allowed transitions are defined in one place on the server. Reject any transition not defined there. Store a before-snapshot for every change so rollback is possible where technically feasible, and write an append-only audit log entry for every state change.

## Folder layout

```
CLAUDE.md, DESIGN.md
design/                     theme source and its build script (`npm run theme:build`)
docs/                       DEVELOPMENT_STATUS.md, architecture/, adr/, testing/, runbook/
supabase/migrations/        append-only migrations
supabase/tests/             pgTAP
supabase/functions/         Edge Functions (Deno): create-verification, verify-site, start-analysis,
                            firecrawl-test, search-console, seo-ai, wordpress, competitors, inngest; shared server code in _shared/
                            (ai/, analysis/, competitors/, crawl/, crawl/html/, seo/, dataforseo/, wordpress/)
wordpress/asimply-connector/  the WordPress connector plugin (PHP); local test sites in tests/wordpress/
src/app-routes/             routes
src/components/, src/features/, src/lib/
tests/                      unit tests (*.test.ts[x]), fixtures/, helpers/, e2e/ (Playwright),
                            security/ (HTTP probes against the local PostgREST)
scripts/                    E2E stack, secret scan, tooling, bench/ (audit query benchmarks, local only)
```

Backend-only code lives in `supabase/functions/_shared` (the "server" rules above apply there).

## Commands

- Dev server: `npm run dev` (port 3000, local stack, compatibility check first) with `npm run dev:backend`
  (Edge Functions and Inngest) in a second terminal: `docs/runbook/local-development.md`. `npm run dev:hosted` targets
  `.env.local` (the hosted project is at M3 and is refused by the check).
- Typecheck (the `lint` script runs `tsc --noEmit`): `npm run lint`
- Unit tests: `npm test` (new test files must be added to the script's file list)
- Build: `npm run build`
- Database tests: `npm run test:db` (local stack, rolled-back transactions; new migrations: `supabase migration up --local`;
  proving migrations from empty needs the guarded reset under "Data protection")
- Local database backups: `npm run db:local -- backup | list | verify <id> | rehearse <id>`; restore and reset as
  described under "Data protection"
- HTTP security probes: `npm run test:security` (local PostgREST only; refuses any non-local endpoint)
- End to end: `npm run test:e2e` (isolated local Supabase; reload data with `npm run test:e2e:db -- load`; 3 workers locally)
- Edge Functions: from `supabase/functions`, `deno check --config inngest/deno.json inngest/index.ts`, `deno check --config search-console/deno.json search-console/index.ts` and `deno check --config seo-ai/deno.json seo-ai/index.ts`, `deno check --config wordpress/deno.json wordpress/index.ts`, `deno check --config competitors/deno.json competitors/index.ts`; the other four with `deno check --node-modules-dir=none <fn>/index.ts`. Delete any root `deno.lock` this creates.
- Secret scan: `npm run check:secrets` (tracked files) and `npm run check:secrets:history`
- Audit query benchmarks (local stack only; `npm run db:local -- backup` first, then afterwards restore that backup
  with `npm run db:local -- restore <id> --confirm-replace-local-data` to remove the seed): seed with
  `Get-Content scripts/bench/audit-seed.sql -Raw | docker exec -i <db container> psql -U supabase_admin -d postgres`,
  then `node scripts/bench/audit-bench.mjs [iterations] [out.json]`; index candidates with `scripts/bench/audit-index-candidates.sql`.
  Indexes are added only when these measurements justify them.
- Local database: `supabase start` and `supabase stop`. The CLI is linked to the hosted development project: never use `--linked`/`--remote` for writes without explicit approval.

## Definition of Done

A change is done only when:

- the acceptance criteria in the spec are met
- inputs and AI outputs are validated
- server-side authorization is checked
- loading, empty, error and not-configured states exist
- errors are handled and shown honestly
- tests exist and pass, including failure cases
- sensitive actions write audit log entries
- no secrets, mock data or debug logging remain
- lint, typecheck, tests and build pass
- a human has read the whole diff
