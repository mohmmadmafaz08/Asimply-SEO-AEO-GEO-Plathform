# Asimply: engineering rules

These rules apply to every AI coding assistant working in this repo (GitHub Copilot, Claude Code, others) and to humans. Read this file and `docs/SPEC.md` before making changes.

## Product

Asimply AI is a B2B SaaS that helps businesses improve visibility in traditional search (SEO), answer engines (AEO) and AI-generated answers (GEO). It analyses a verified website, proposes a ranked optimization plan, applies approved changes (WordPress first), verifies them, and reports results. The product name must stay configurable in `src/lib/config.ts`.

## Current status

- The frontend was exported from an AI design tool as a Vite + react-router app and is being ported to Next.js (App Router).
- Backend, database, auth, crawler and integrations are not built yet. Build them one milestone at a time (see `docs/` playbook).
- Until a feature has a real backend, its screen shows an honest empty or "not configured" state.

## Stack

- Next.js (App Router), TypeScript (strict), Tailwind CSS, shadcn/ui-style components, Recharts
- Supabase: Postgres, Auth, Storage, Row Level Security
- Inngest for background jobs
- Vitest (unit), pgTAP via `supabase test db` (database), Playwright (end to end)
- Sentry (errors), Langfuse (LLM logs), Upstash (rate limiting), Resend (email), Razorpay (billing)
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
  - crawl only domains the organization has verified
  - respect robots.txt and rate-limit per domain
- Always require explicit approval for: canonical changes, robots.txt changes, indexing changes, major page rewrites and new article publishing.
- Deleting pages or content is never automated.
- The AI proposes; deterministic server code executes. Never let AI output run as code or trigger changes directly.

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

## Task status model

Tasks move through: suggested, awaiting approval, approved, in progress, applied, verified, failed, rejected, rolled back. Allowed transitions are defined in one place on the server. Reject any transition not defined there. Store a before-snapshot for every change so rollback is possible where technically feasible, and write an append-only audit log entry for every state change.

## Folder layout

```
CLAUDE.md
docs/            SPEC.md, ARCHITECTURE.md, SECURITY.md, RUNBOOK.md, adr/
supabase/        migrations/, tests/, seed.sql, config.toml
src/app/         routes only
src/components/  ui/, shared/
src/features/    one folder per feature
src/server/      auth, authz, db, audit, crawler, ai, integrations, jobs
src/lib/         config, env validation, utilities
src/demo/        mock data (demo only)
tests/e2e/       Playwright
.github/         workflows, copilot-instructions.md
```

## Commands

- Dev server: `npm run dev`
- Lint: `npm run lint`
- Typecheck: `npm run typecheck`
- Unit tests: `npm test`
- Database tests: `supabase test db`
- End to end: `npm run test:e2e`
- Local database: `supabase start` and `supabase stop`
- Generate DB types: `supabase gen types typescript --local > src/lib/db.types.ts`

(Adjust script names to match `package.json` once they exist.)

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
