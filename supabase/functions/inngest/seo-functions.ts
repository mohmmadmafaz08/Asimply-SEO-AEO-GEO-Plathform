import { NonRetriableError } from 'npm:inngest@4.27.0';
import { z } from 'zod';
import { inngest } from '../_shared/inngest.ts';
import { googleConfig } from '../_shared/seo/google/config.ts';
import { refreshInsights } from '../_shared/seo/insights/refresh.ts';
import { createSupabaseInsightsStore } from '../_shared/seo/insights/supabase-store.ts';
import { GSC_SYNC_REQUESTED_EVENT } from '../_shared/seo/sync/events.ts';
import { createSupabaseSyncStore, failStaleSyncRuns } from '../_shared/seo/sync/supabase-store.ts';
import { SyncError } from '../_shared/seo/sync/types.ts';
import { recordFailure, runGscSync, type SyncStepRunner, toSyncError } from '../_shared/seo/sync/worker.ts';
import { importTokenKey } from '../_shared/seo/token-crypto.ts';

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

export async function reconcileSeo(): Promise<{ endedStaleSyncRuns: number }> {
  return { endedStaleSyncRuns: await failStaleSyncRuns() };
}
