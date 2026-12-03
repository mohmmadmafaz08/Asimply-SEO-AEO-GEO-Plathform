# Link verification: controlled local integration

`supabase/functions/_integration/` (not deployed: the folder starts with `_`) runs the real site-crawl
worker, the real Supabase store against the **local** database and real Inngest durable execution
(memoized steps, sleeps, retries after a thrown step), with injected fixtures for the page provider, the
own fetcher (robots, sitemap, source) and the link status fetcher. Production wiring and its SSRF
safeguards are not changed; the harness opens no connection to any website and sends no Firecrawl
request. It refuses to run unless `SUPABASE_URL` is a local address.

Scenarios (`link-scenarios.ts`): 404 then 404 (confirmed), 404 then 200, cancellation during the
confirmation wait, a 429 recorded before an injected crash and replay, a crash after an observation was
recorded, and redirects (HEAD 405 → GET → redirect, loop, off-site, changing destination, redirect to a
404). Each checks outcomes, request sequence, the crawl delay between requests (≥ 1 s) and timing.

Since M4.5c two scenarios also check site-wide findings (rule → count and affected pages) after the real
aggregation step: `site-rules` (a complete crawl of fixture pages with a duplicate title, identical and near-identical
content, a canonical to a 404 page, a missing hreflang return link, a sitemap-only page and a link to a
robots-blocked page) and `site-links` (a crawl capped at two pages whose left-out targets are link-checked: a broken
link from two pages, a redirect to a broken page and a redirected link). `LINK_HARNESS_ONLY=site-rules,site-links`
runs a subset. Page limits are set per scenario on the test organization.

## Run

1. `supabase start`, then `npm run test:e2e:db -- load` (the harness uses the E2E project
   `e31d67be-…`; override with `LINK_HARNESS_PROJECT` / `LINK_HARNESS_ACTOR`).
2. Start the Inngest Dev Server pointed at the harness:
   `inngest dev -u http://127.0.0.1:8945/api/inngest --no-discovery`
3. In PowerShell, with the local service-role key from `supabase status -o env` (never a hosted key):
   ```
   $env:SUPABASE_URL='http://127.0.0.1:54321'; $env:SUPABASE_SERVICE_ROLE_KEY='<local key>'
   $env:INNGEST_DEV='1'; $env:INNGEST_BASE_URL='http://127.0.0.1:8288'
   deno run -A --config supabase/functions/inngest/deno.json supabase/functions/_integration/link-replay.ts
   ```
   Each scenario prints one JSON line with `PASS`/`FAIL`; the exit code is non-zero on any failure. The
   two stack traces in the output are the injected crashes, logged by the Inngest SDK.
4. Delete any root `deno.lock`, stop the Dev Server and reload the snapshot (`npm run test:e2e:db -- load`):
   the harness creates eight site runs (the daily site-run limit is raised for the test organization
   while it runs, and the limits row is deleted at the end).
