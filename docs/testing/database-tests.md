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

# Re-apply migrations from scratch after changing them
supabase db reset

# Stop and free resources (add --no-backup to discard the local volume)
supabase stop
```

`supabase db reset` and `supabase test db` without `--remote`/`--linked` target only the local stack.
The CLI prints `Target: local stack (127.0.0.1:54322)` to confirm this.

## Last result

2026-11-29, local stack, after replaying all 12 migrations: `Files=7, Tests=74 ... Result: PASS`.

## Notes

- Tests run inside transactions and roll back; they create their own organizations, projects and members.
- Fixtures act as the `authenticated` role with a Clerk-style `sub` claim, and as `service_role` for backend-only
  setup, matching production privileges. Do not grant browser roles extra privileges to make a test pass.
