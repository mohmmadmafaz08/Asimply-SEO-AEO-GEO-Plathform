# Local full-site workflow and the live workflow test (M4.9)

Full-site analysis is **off by default** everywhere. It can be enabled only for local development, by two
switches that must both be set:

| Switch | Where | Effect |
|---|---|---|
| `ANALYSIS_SITE_SCOPE=local` | env file of `supabase functions serve` | `start-analysis` accepts `{ scope: 'site' }`. It is honoured only when `SUPABASE_URL` is a local stack (`kong`, `localhost`, `127.0.0.1`, `host.docker.internal`), so the variable cannot enable it on a hosted project. Otherwise `403 SITE_ANALYSIS_DISABLED`. |
| `VITE_SITE_ANALYSIS=local` | environment of `vite` / `vite build` | The Website Audit header offers "Analyse full site". The button is only an offer; the server switch decides. |

Everything else is unchanged: owner/admin/editor role, verified ownership and business context are required, and
the organization limits apply (default 10 pages per full-site run, 5 full-site runs per day, 300 provider requests
per 30 days; `organization_usage_limits` overrides them per organization).

## Running the stack for the workflow

1. `supabase start` (see "Ports" below if 543xx is unavailable).
2. Functions env file (keep it outside the repository; never commit it):

   ```
   INNGEST_DEV=1
   INNGEST_BASE_URL=http://host.docker.internal:8288
   INNGEST_SERVE_ORIGIN=http://127.0.0.1:<api port>
   INNGEST_EVENT_KEY=<event key>           # any value for the Dev Server
   FIRECRAWL_API_KEY=<your key>            # real requests: costs credits
   CLERK_JWKS_URL=https://<clerk frontend api>/.well-known/jwks.json
   CLERK_JWT_ISSUER=https://<clerk frontend api>
   ANALYSIS_SITE_SCOPE=local
   ```

   For credit-free runs, point `FIRECRAWL_API_URL` at a local fake of `/v2/scrape` instead.
3. `supabase functions serve --env-file <file>`, then the Inngest Dev Server:
   `npx inngest-cli@1.53.0 dev -u http://127.0.0.1:<api port>/functions/v1/inngest --no-discovery`, and register
   the app once with `PUT http://127.0.0.1:<api port>/functions/v1/inngest`.
4. `VITE_SITE_ANALYSIS=local npm run dev`.

A user then signs in, creates an organization and project (onboarding), verifies ownership, saves the business
context (this starts a homepage analysis), and uses "Analyse full site" and "Run again" in the Website Audit.
Progress is shown in the header; Analysis History offers "Compare with previous". No database operation is needed.

## The live workflow test (opt-in, spends Firecrawl credits)

`tests/e2e/live/site-workflow.spec.ts` runs that path end to end in the signed-in test user's browser against the
real Firecrawl API. It is not part of `npm run test:e2e`; its Playwright project exists only when
`LIVE_SITE_WORKFLOW=1`:

```powershell
$env:LIVE_SITE_WORKFLOW='1'; $env:VITE_SITE_ANALYSIS='local'; npx playwright test --project=live
```

Ownership: the team site publishes one verification meta tag. A new project gets a new random token and the test
cannot edit the team site, so it assigns the published token to the new pending challenge with the local service
role key (the stand-in for "the owner publishes the token"). Verification itself is the real `verify-site` check
of the live homepage. The test refuses to write to anything but a local stack.

## Ports

Windows can reserve TCP ranges that include 54321–54329 (`netsh int ipv4 show excludedportrange protocol=tcp`).
Do not edit `supabase/config.toml` for this: the Supabase CLI reads overrides from the environment, so set them in
the shell (or your PowerShell profile) before every `supabase` command:

```powershell
$env:SUPABASE_API_PORT='55321'; $env:SUPABASE_DB_PORT='55322'; $env:SUPABASE_DB_SHADOW_PORT='55320'
$env:SUPABASE_DB_POOLER_PORT='55329'; $env:SUPABASE_STUDIO_PORT='55323'; $env:SUPABASE_LOCAL_SMTP_PORT='55324'
$env:SUPABASE_ANALYTICS_PORT='55327'
```

`supabase status` then reports the overridden ports, and every repository script (E2E, database snapshot, HTTP
probes, benchmarks) reads them from there. Use the same variables in every shell that runs `supabase` commands,
including the one that starts `supabase functions serve` and the Inngest Dev Server URL.
