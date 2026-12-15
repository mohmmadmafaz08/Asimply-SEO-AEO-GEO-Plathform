# Local development

The app on http://localhost:3000 runs against the **local** Supabase stack. That stack has every migration
applied, runs the Edge Functions and the Inngest Dev Server, and uses the Clerk development instance. The hosted
project is not used for development; see "Hosted backend" below.

## Start

1. Start Docker, then `supabase start`. If Windows reserves ports 543xx, set the `SUPABASE_*_PORT` overrides for
   that command; see `docs/testing/live-site-workflow.md`, "Ports".

   `npm run dev` and `npm run dev:backend` need no overrides in later terminals. They read the port mappings of the
   running containers from Docker (`docker inspect` of the containers labelled with `project_id`), then run
   `supabase status -o json` with those ports. That gives the URL and the publishable key, and works with Supabase
   CLI 3.2 and 3.5 alike. Other `supabase` commands, such as `npm run test:db` (`supabase test db`) and
   `supabase migration up --local`, still need the overrides when the ports differ from `config.toml`; without them
   `test:db` fails with `ECONNREFUSED 127.0.0.1:54322`. Never use a raw `supabase db reset`
   (`docs/runbook/local-database-safety.md`).
2. `npm run dev:backend` (keep it running). It starts `supabase functions serve` and the Inngest Dev Server, then
   registers the worker. It sets these itself:
   - the Inngest settings, matched to the running stack;
   - `CLERK_JWKS_URL` and `CLERK_JWT_ISSUER`, derived from `VITE_CLERK_PUBLISHABLE_KEY` and checked against
     `[auth.third_party.clerk]` in `supabase/config.toml`;
   - `ANALYSIS_SITE_SCOPE=local`;
   - `COMPETITOR_ANALYSIS=local`, which lets the local worker read competitors' public pages (ADR 0012).

   Secrets come from `supabase/functions/.env`, which is git-ignored:

   ```
   FIRECRAWL_API_KEY=<key>          # real analyses spend Firecrawl credits
   # FIRECRAWL_API_URL=http://host.docker.internal:8787   # optional local fake, zero credits
   ```

   To use another file for one session: `npm run dev:backend -- --env-file <path>`. `SUPABASE_*` values in it are
   ignored, because the local stack provides them.
3. `npm run dev`. It runs the compatibility check, then starts Vite on port 3000 with the local stack's URL and
   publishable key, and with "Analyse full site" enabled (`VITE_SITE_ANALYSIS=local`).

   `.env.local` keeps the Clerk publishable key, and its hosted `VITE_SUPABASE_*` values are overridden. Those
   values matter only for `npm run dev:hosted`.

## Compatibility check (runs before Vite starts)

`npm run dev` refuses to start, with a message that says what to do, when:
- the local stack is not running, or its API URL is not local;
- a migration file in `supabase/migrations` is not applied to the local database. The applied versions are read with
  `psql` inside the database container as one JSON value. Fix: `supabase migration up` (keeps data; never a raw reset, see `docs/runbook/local-database-safety.md`);
- the Clerk instance in `.env.local` differs from the one the local stack trusts;
- the backend's API does not know one of the 13 `audit_*` functions the Website Audit needs. The probe calls each
  of them with the public key and null arguments. A 404 means the function is missing; the function itself never
  runs.

It warns, but still starts, when the Edge Functions or the Inngest Dev Server are not running.

## Hosted backend

`npm run dev:hosted` uses `.env.local` as it is and runs the same function probe first. The hosted development
project (`obryxulullznoveuigfk`) has had migrations up to `20261129130000` (M3) applied since 2026-12-05, so the
command stops and lists the missing functions. Applying the M4 migrations there needs explicit approval. The plan
and its risks are in `docs/DEVELOPMENT_STATUS.md`, under "Hosted backend is at M3".
