# Algorithm updates: local validation (M8)

Local stack only. Nothing here calls Gemini or WordPress, and nothing writes to the demonstration project.
`ingest` fetches Google's public status feed (no account, no key).

## Steps

```powershell
# 1. Stack and backend (see docs/runbook/local-development.md)
supabase start
npm run db:local -- backup                      # before applying migrations
supabase migration up --local                   # applies 20261223090000, 20261224090000 and 20261225090000

# 2. Official updates (real data). Run twice: the second run reports 0 inserted and N unchanged.
npx tsx scripts/updates-local.ts ingest

# 3. Synthetic validation organization "Algorithm validation (synthetic)", 7 projects on *.updates.test, anchored on
#    the most recent completed official core update with 28 final days after it. Assessed twice (idempotent).
npx tsx scripts/updates-local.ts seed --member <your clerk user id>:owner [--member <user>:editor]

# 4. Optional: assess one local project (reads local data only)
npx tsx scripts/updates-local.ts assess <project id>

# 5. Remove the synthetic organization afterwards
npx tsx scripts/updates-local.ts remove
```

Then open `npm run dev`, switch to the synthetic organization and go to SEO Intelligence → Algorithm Updates.

## Expected results (anchor: May 2026 core update, data through 2026-12-11)

| Project | Anchor outcome | Shows |
|---|---|---|
| Synthetic: decline after an update | Decline · final | pages that lost clicks, new audit finding, applied title change, executable title/meta items |
| Synthetic: improvement after an update | Improvement · final | monitoring-only plan |
| Synthetic: no material change | No material change · final | |
| Synthetic: mixed page changes | Mixed · final | pages down and up with site totals unchanged |
| Synthetic: missing days | Insufficient data | missing days are not zero |
| Synthetic: insufficient history | Insufficient data | no baseline |
| Synthetic: no search traffic | Insufficient data | volume minimums |

On every project: the ongoing December 2026 core update is pending (preliminary), the Discover update is not
applicable. Re-running `seed` or `assess` stores the same results (`stale: 0`).

## Browser workflow (opt-in)

With `npm run dev:backend` running and the Clerk test user seeded as `--member <id>:editor`:

```powershell
$env:SUPABASE_API_PORT='55321'; $env:UPDATES_WORKFLOW='1'
npx playwright test --project=updates
```

`tests/e2e/live/updates-workflow.spec.ts` walks timeline, impact, investigation, recovery plan (edit, dismiss, restore,
tasks), progress and Action Plan on the decline project, opens the six other scenarios, and checks tablet and 390 px for
horizontal overflow. Screenshots go to `tests/e2e/.local/updates/` (git-ignored). Re-seed before each run: the workflow
stores decisions and creates tasks. It makes no AI call and writes to no website.

## Tests

- Unit: `tests/seo-updates.test.ts` (feed parsing on the real feed copy), `tests/seo-update-impact.test.ts` (rules),
  `tests/ai-recovery.test.ts`, `tests/seo-updates-frontend.test.ts`, in `npm test`.
- Database: `supabase/tests/seo_updates_test.sql` in `npm run test:db`.
- HTTP probes: `tests/security/updates-boundary.test.ts` in `npm run test:security` (restores the ingestion state).
- Design: the four `seo-update*` screens in `tests/e2e/authenticated/design-review.spec.ts`.
