# Inngest setup for background analysis (M2)

Until these steps are done, `start-analysis` returns `503 ANALYSIS_NOT_CONFIGURED` (no runs are queued), and the
`inngest` Edge Function rejects every request ("In cloud mode but no signing key found").

## 1. Create the app environment

1. Sign in at <https://app.inngest.com> and open (or create) the **Production** environment.
2. In that environment's key settings, create an **Event Key** (for example named `asimply-supabase`) and copy it.
3. Copy the environment's **Signing Key**.

(Inngest's docs describe both keys under "API Keys, Event Keys & Signing Keys"; menu labels may differ slightly.)

Never paste either key into code, chat, `.env` files that are committed, or the browser app.

## 2. Store the keys as Supabase secrets

Run in your own terminal (replace the placeholders; the values stay on your machine and in Supabase):

```bash
supabase secrets set --project-ref obryxulullznoveuigfk \
  INNGEST_EVENT_KEY=<event key> \
  INNGEST_SIGNING_KEY=<signing key>
```

Secrets apply to new function invocations immediately; no redeploy is needed.

## 3. Sync the app

1. In the Inngest dashboard (Production): **Apps → Sync new app**.
2. App URL: `https://obryxulullznoveuigfk.supabase.co/functions/v1/inngest`
3. Confirm two functions appear: **Website analysis run** (`analysis-run`, event `analysis/run.requested`) and
   **Analysis dispatch reconciliation** (`analysis-reconciler`, cron every 5 minutes).

Resync (Apps → asimply → Resync) after deploying changes to `supabase/functions/inngest`.

## 4. Check

- `curl -sS https://obryxulullznoveuigfk.supabase.co/functions/v1/inngest` should no longer report a missing signing key
  in the function logs, and unsigned `POST` requests must still be rejected.
- Start an analysis from a verified project's Overview. Overview shows: Analysis queued → Fetching website →
  Analysing website → Saving results → Analysis completed.

## How delivery stays reliable

- `create_analysis_run` writes the run **and** its `analysis_dispatch_outbox` row in one transaction.
- `start-analysis` sends the event immediately with the stable ID `analysis-run-<runId>` (Inngest ignores repeats
  of the same ID for 24 hours). If the send fails, the row stays `pending`.
- `analysis-reconciler` (every 5 minutes) re-sends due rows with exponential backoff and ends stale runs.
  Starting an analysis again for the same project also retries delivery of its active run.
- After 8 failed sends the run is marked `failed` with `DISPATCH_FAILED`. Runs queued for 45 minutes, or running
  without progress for 20 minutes, are ended by `fail_stale_analysis_runs` so a project is never blocked.

## Limits

Defaults per organization: 20 analysis runs per day and 300 Firecrawl requests per 30 days. Override per
organization (service role / SQL editor):

```sql
insert into public.organization_usage_limits (organization_id, max_analysis_runs_per_day, max_firecrawl_requests_per_30_days)
values ('<organization id>', 50, 1000)
on conflict (organization_id) do update
  set max_analysis_runs_per_day = excluded.max_analysis_runs_per_day,
      max_firecrawl_requests_per_30_days = excluded.max_firecrawl_requests_per_30_days,
      updated_at = now();
```
