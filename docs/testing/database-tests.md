# Database tests (pgTAP, local and isolated)

All seven suites in `supabase/tests/` run against a **local** Supabase database built from
`supabase/migrations/`. No production data is touched.

## Requirements

- Docker Desktop running (`docker version` shows a Server version).
- Supabase CLI (`supabase --version`).

## Commands

```bash
# Start only what pgTAP needs (the database). Applies every migration from scratch.
supabase start -x gotrue,realtime,storage-api,imgproxy,kong,mailpit,postgrest,postgres-meta,studio,edge-runtime,logflare,vector,supavisor

# Run all suites (pg_prove in a container against the local database)
npm run test:db          # = supabase test db

# Apply new migrations (keeps the development data)
supabase migration up --local

# Rebuild from empty: only with a verified backup and the user's approval
# (docs/runbook/local-database-safety.md). A raw reset is blocked.
npm run db:local -- backup
npm run db:local -- reset --backup <id> --user-approved --then-restore

# Stop and free resources (never --no-backup: it deletes the local database volume)
supabase stop
```

`supabase migration up --local` and `supabase test db` without `--remote`/`--linked` target only the local stack.
The CLI prints `Target: local stack (127.0.0.1:54322)` to confirm this.

## Last result

2026-11-29, local stack, after replaying all 12 migrations: `Files=7, Tests=74 ... Result: PASS`.

## Notes

- Tests run inside transactions and roll back; they create their own organizations, projects and members.
- Fixtures act as the `authenticated` role with a Clerk-style `sub` claim, and as `service_role` for backend-only
  setup, matching production privileges. Do not grant browser roles extra privileges to make a test pass.
