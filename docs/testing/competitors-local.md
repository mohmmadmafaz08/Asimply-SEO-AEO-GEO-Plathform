# Competitor Intelligence: local validation (M9)

Local stack only. Nothing here calls Gemini, Firecrawl, Google or WordPress, and nothing writes to the demonstration
project. Synthetic websites use reserved `.example` names; no such company exists.

## Steps

```powershell
# 1. Stack, migrations and backend (see docs/runbook/local-development.md)
supabase start
npm run db:local -- backup                      # before applying migrations
supabase migration up --local                   # applies 20261226090000 and 20261226090100
npm run dev:backend                             # second terminal; sets COMPETITOR_ANALYSIS=local

# 2. Two validation organizations (replaced on every seed)
npx tsx scripts/competitors-local.ts seed --member <your clerk user id>:owner [--member <user>:editor]

# 3. Optional: one more analysis of a synthetic project (1 or 2) on website version 1 or 2
npx tsx scripts/competitors-local.ts read 2 1

# 4. Remove both organizations afterwards
npx tsx scripts/competitors-local.ts remove
```

Only the network is replaced: the crawler, rules and database functions are the real ones. The "Analyse competitors"
button uses the real network, so on the synthetic projects every `.example` website fails with it; use `read` instead.

## What the seed contains

| Organization and project | Shows |
|---|---|
| Competitor validation (synthetic): Synthetic: compared twice | Four competitors (direct, overlapping, little overlap, blocked by robots.txt), two readings two weeks apart, 5 changes, 16 opportunities, and one synthetic alert (SEO Intelligence → Monitoring) whose period overlaps the changes |
| Competitor validation (synthetic): Synthetic: no competitor yet | The empty state, suggestions from the business context and the first-time path |
| Competitor live reading (local): Live: public websites | A project for reading real public websites through the app itself |

## Browser workflow (opt-in)

With `npm run dev:backend` running and the Clerk test user seeded as `--member <id>:editor`:

```powershell
$env:SUPABASE_API_PORT='55321'; $env:COMPETITORS_WORKFLOW='1'
$env:COMPETITORS_LIVE='1'    # optional: also reads appinventiv.com, simform.com and intellectsoft.net
npx playwright test --project=competitors --workers=1
```

`tests/e2e/live/competitors-workflow.spec.ts` adds a competitor, checks that a duplicate, the own website and a private
address are refused, compares, edits, dismisses and restores an opportunity, creates a task, saves a keyword, records
changes and removes the competitor. It then opens every area at 1440, 820 and 390 px and in dark mode. Screenshots go to
`tests/e2e/.local/competitors/` (git-ignored). Re-seed before each run.

The live part takes about three minutes, reads at most eleven pages per website, at least one second apart, and follows
robots.txt. The limits are 6 analyses per project and 20 per organization in 24 hours.

## Tests

- Unit (`npm test`): `competitors-target`, `competitors-crawl`, `competitors-worker`, `competitors-analysis`,
  `competitors-handler`, `competitors-frontend`, `ai-competitive`.
- Database (`npm run test:db`): `supabase/tests/competitors_test.sql`, and the inventory in `audit_privileges_test.sql`.
- HTTP probes (`npm run test:security`): `tests/security/competitors-boundary.test.ts`.
- Design: the `competitors*` screens in `tests/e2e/authenticated/design-review.spec.ts`. Their data in
  `tests/fixtures/competitors/synthetic.json` is a stored response of the synthetic project.
