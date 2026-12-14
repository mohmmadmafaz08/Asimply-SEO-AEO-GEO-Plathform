import { NonRetriableError } from 'npm:inngest@4.27.0';
import { z } from 'zod';
import { inngest } from '../_shared/inngest.ts';
import { googleConfig } from '../_shared/seo/google/config.ts';
import { runMonitoring } from '../_shared/seo/monitoring/run.ts';
import { createScheduledRun, createSupabaseMonitoringStore, dueProjects } from '../_shared/seo/monitoring/supabase-store.ts';
import { refreshInsights } from '../_shared/seo/insights/refresh.ts';
import { createSupabaseInsightsStore } from '../_shared/seo/insights/supabase-store.ts';
import { GSC_SYNC_REQUESTED_EVENT, gscSyncEvent } from '../_shared/seo/sync/events.ts';
import { createSupabaseSyncStore, failStaleSyncRuns } from '../_shared/seo/sync/supabase-store.ts';
import { SyncError } from '../_shared/seo/sync/types.ts';
import { recordFailure, runGscSync, type SyncStepRunner, toSyncError } from '../_shared/seo/sync/worker.ts';
import { importTokenKey } from '../_shared/seo/token-crypto.ts';
import { runImpact } from '../_shared/seo/updates/impact/run.ts';
import { pacificDate } from '../_shared/seo/updates/parse.ts';
import { createSupabaseImpactStore, createSupabaseUpdatesStore } from '../_shared/seo/updates/supabase-store.ts';
import { syncUpdates } from '../_shared/seo/updates/sync.ts';

const eventDataSchema = z.object({ runId: z.string().uuid(), projectId: z.string().uuid() });

function syncDeps() {
  const config = googleConfig((name) => Deno.env.get(name));
  return {
    store: createSupabaseSyncStore(),
    http: { fetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
      sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)) },
    config,
    importKey: () => importTokenKey(config?.encryptionKey),
    now: () => Date.now(),
    nonRetriable: (error: SyncError) => new NonRetriableError(`[${error.code}] ${error.message}`, { cause: error }),
    refreshInsights: (projectId: string) => refreshInsights(createSupabaseInsightsStore(), projectId),
    evaluateMonitoring: (projectId: string) => runMonitoring(createSupabaseMonitoringStore(), projectId),
    assessUpdates: (projectId: string) => runImpact(createSupabaseImpactStore(), projectId, pacificDate(new Date().toISOString())),
  };
}

export const gscSync = inngest.createFunction(
  {
    id: 'seo-gsc-sync',
    name: 'Search Console synchronization',
    triggers: { event: GSC_SYNC_REQUESTED_EVENT },
    retries: 3,
    // One synchronization per project at a time (the database also allows only one active run), and a gentle
    // global limit so several projects cannot exhaust the per-user Search Console quota together.
    concurrency: [{ key: 'event.data.projectId', limit: 1 }, { limit: 2 }],
    idempotency: 'event.data.runId',
    timeouts: { start: '30m', finish: '40m' },
    onFailure: async ({ event, error }) => {
      const data = eventDataSchema.safeParse(event.data.event.data);
      if (!data.success) return;
      const failure = toSyncError(error.cause ?? error);
      await recordFailure({ store: createSupabaseSyncStore() }, data.data.runId,
        failure.code === 'SYNC_FAILED' ? new SyncError('SYNC_FAILED', 'The synchronization failed after retries.', false) : failure);
    },
  },
  async ({ event, step }) => {
    const data = eventDataSchema.safeParse(event.data);
    if (!data.success) throw new NonRetriableError('[INVALID_EVENT] The synchronization event payload is invalid.');
    // Step results are plain JSON counts, so a replayed value equals the original (see worker.ts).
    const runner: SyncStepRunner = { run: <T>(id: string, fn: () => Promise<T>) => step.run(id, fn) as unknown as Promise<T> };
    return runGscSync({ runId: data.data.runId }, runner, syncDeps());
  },
);

/** Projects examined per scheduler tick (each also limited per project and organization in SQL). */
const SCHEDULE_BATCH = 20;

// Scheduled monitoring: every hour, create a 'scheduled' run for each project whose schedule is due and send its
// event. seo_create_sync_run refuses duplicates (one active run per project) and the 12-runs-per-day limit; a failed
// scheduled run waits a full interval before the next attempt.
export const gscSchedule = inngest.createFunction(
  {
    id: 'seo-gsc-schedule',
    name: 'Search Console scheduled synchronization',
    triggers: { cron: '17 * * * *' },
    retries: 1,
    concurrency: { limit: 1 },
  },
  async ({ step }) => {
    const due = await step.run('due-projects', () => dueProjects(SCHEDULE_BATCH));
    const runs: { runId: string; projectId: string }[] = [];
    for (const { projectId } of due) {
      const runId = await step.run(`create-run-${projectId}`, () => createScheduledRun(projectId));
      if (runId) runs.push({ runId, projectId });
    }
    if (runs.length > 0) await step.sendEvent('dispatch-scheduled', runs.map((run) => gscSyncEvent(run.runId, run.projectId)));
    return { due: due.length, scheduled: runs.length };
  },
);

// Official Google update ingestion (M8): every 3 hours, one request to Google's public Search Status Dashboard feed.
// One ingestion at a time (a lease in SQL); a failure records its code and keeps the stored updates. Projects are
// re-assessed after their next Search Console synchronization.
export const searchUpdatesSync = inngest.createFunction(
  { id: 'seo-search-updates-sync', name: 'Official Google update ingestion', triggers: { cron: '41 */3 * * *' }, retries: 1,
    concurrency: { limit: 1 } },
  async ({ step }) => step.run('ingest', () => syncUpdates(createSupabaseUpdatesStore(),
    { fetch: (input: string, init: RequestInit) => fetch(input, init) })),
);

export async function reconcileSeo(): Promise<{ endedStaleSyncRuns: number }> {
  return { endedStaleSyncRuns: await failStaleSyncRuns() };
}
