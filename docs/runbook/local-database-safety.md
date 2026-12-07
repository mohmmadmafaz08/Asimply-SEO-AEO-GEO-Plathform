# Local database safety: backup, restore, guarded reset

The local Supabase database (`postgres` in container `supabase_db_<project_id>`) is the persistent development
database. It holds real data that cannot be recreated cheaply: organizations, verified projects, Google Search Console
connections and syncs, and audits that cost Firecrawl credits. Treat it like production data.

**Why this exists.** On 2026-12-07 a raw `supabase db reset --local`, run to prove migrations, deleted the local
development organization, its members, the Search Console connection and a 4-page site audit. There was no backup, no
WAL archive and no copy in the hosted project, so nothing could be recovered.

## Commands (`scripts/local-db.mjs`, local stack only)

| Command | What it does | Changes the active database? |
|---|---|---|
| `npm run db:local -- backup [--label x]` | `pg_dump -Fc` of the whole database into `backups/local/<id>/db.dump` with a manifest (SHA-256, migration list, per-table row count and content hash), then verifies it | No |
| `npm run db:local -- verify <id>` | Restores the dump into the throwaway database `asimply_restore_check`, compares every table in `public` and `audit_internal` with the manifest, drops the throwaway database | No |
| `npm run db:local -- rehearse <id>` | Same as verify, then runs the real restore procedure (truncate plus data-only reload) against the throwaway database with a stray row in it, and compares again | No |
| `npm run db:local -- list` | Lists backups with verification state and headline counts | No |
| `npm run db:local -- restore <id> --confirm-replace-local-data [--allow-schema-change]` | Takes and verifies a pre-restore backup, then, in one transaction, empties every data table and loads the backup's rows; compares afterwards | Yes: needs the user's approval |
| `npm run db:local -- reset --backup <id> --user-approved [--then-restore]` | Refuses unless the backup is verified, under 30 minutes old and the data is unchanged since; then rebuilds from migrations, optionally restoring the data | Yes: needs the user's approval |

`backups/` is git-ignored. Backups contain real data and encrypted credentials: keep them on this machine.

A backup is refused if data changes while it is taken (a background job writing); stop `dev:backend` and retry.

## Guards

- **Claude Code hook.** `.claude/settings.json` runs `scripts/guard-db-commands.mjs` before every shell command. It
  denies a raw `supabase db reset`, `supabase stop --no-backup`, `supabase db push`, Docker volume removal, removing
  the database container and dropping `postgres`, and asks before the guarded reset or restore. It matches command
  text, so a command that only mentions those words (in a string) is blocked too: use the file tools for such edits.
- **E2E loader.** `npm run test:e2e:db -- load` replaces only the snapshot organization, and refuses if that
  organization has a member other than the local placeholder owner and the Clerk test user, or a Search Console
  connection.
- **Tests.** pgTAP files run in rolled-back transactions. The HTTP probes (`npm run test:security`) create their own
  random organizations and delete only those.

## Where the development workspace lives

Keep the development workspace in its own organization, created through onboarding by the real development user.
Never use the E2E snapshot organization for development work: the loader replaces it.

## Routine

1. Before any risky local work (benchmark seeds, migration rebuilds, restore tests): `npm run db:local -- backup`.
2. New migration: `supabase migration up --local` (keeps data).
3. Proving all migrations from empty, with the user's approval: back up, then
   `npm run db:local -- reset --backup <id> --user-approved --then-restore`.
4. Benchmarks: back up, seed, measure, then `npm run db:local -- restore <id> --confirm-replace-local-data`.
