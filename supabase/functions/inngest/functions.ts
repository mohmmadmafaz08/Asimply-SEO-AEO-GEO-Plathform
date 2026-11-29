import { NonRetriableError } from 'npm:inngest@4.27.0';
import { z } from 'npm:zod@4.6.7';
import { FirecrawlClient } from '../_shared/firecrawl.ts';
import { inngest } from '../_shared/inngest.ts';
import { validatePublicWebsiteUrl } from '../_shared/public-website-url.ts';
import { AnalysisError, failureReason } from '../_shared/analysis/errors.ts';
import { ANALYSIS_REQUESTED_EVENT, dispatchPending } from '../_shared/analysis/dispatch.ts';
import { createSupabaseAnalysisStore } from '../_shared/analysis/supabase-store.ts';
import { markRunFailed, runAnalysis, type StepRunner } from '../_shared/analysis/worker.ts';

const eventDataSchema = z.object({
  runId: z.string().uuid(),
  projectId: z.string().uuid(),
});

function firecrawl(): FirecrawlClient {
  const apiKey = Deno.env.get('FIRECRAWL_API_KEY')?.trim();
  if (!apiKey) {
    throw new AnalysisError('FIRECRAWL_NOT_CONFIGURED', 'Website fetching is not configured on the server.', false);
  }
  return new FirecrawlClient(apiKey);
}

export const analysisRun = inngest.createFunction(
  {
    id: 'analysis-run',
    name: 'Website analysis run',
    triggers: { event: ANALYSIS_REQUESTED_EVENT },
    retries: 3,
    // One run per project at a time; the database also allows only one active run.
    concurrency: { key: 'event.data.projectId', limit: 1 },
    // A run is processed once even if its event is delivered again.
    idempotency: 'event.data.runId',
    timeouts: { start: '30m', finish: '15m' },
    onFailure: async ({ event, error }) => {
      const data = eventDataSchema.safeParse(event.data.event.data);
      if (!data.success) return;
      await markRunFailed(createSupabaseAnalysisStore(), data.data.runId, failureReason(error));
    },
  },
  async ({ event, step, attempt }) => {
    const data = eventDataSchema.safeParse(event.data);
    if (!data.success) throw new NonRetriableError('[INVALID_EVENT] The analysis event payload is invalid.');
    const store = createSupabaseAnalysisStore();
    // Inngest returns step results as Jsonify<T>. Every worker step returns plain JSON
    // data, so the replayed value equals T (tests run the worker through a JSON round trip).
    const runner: StepRunner = {
      run: <T>(id: string, fn: () => Promise<T>) => step.run(id, fn) as unknown as Promise<T>,
    };
    return runAnalysis({ runId: data.data.runId, attempt }, runner, {
      store,
      scrape: (url) => firecrawl().scrape(url),
      validatePublicUrl: (url) => validatePublicWebsiteUrl(url),
      nonRetriable: (error: AnalysisError) => new NonRetriableError(error.message, { cause: error }),
    });
  },
);

// Reconciliation: re-sends outbox rows that were never delivered (for example when
// Inngest was unreachable at start time) and ends runs that stopped progressing.
export const analysisReconciler = inngest.createFunction(
  {
    id: 'analysis-reconciler',
    name: 'Analysis dispatch reconciliation',
    triggers: { cron: '*/5 * * * *' },
    retries: 1,
    concurrency: { limit: 1 },
  },
  async ({ step }) => {
    const store = createSupabaseAnalysisStore();
    const ended = await step.run('fail-stale-runs', () => store.failStaleRuns());
    const dispatch = await step.run('dispatch-pending', () =>
      dispatchPending(store, (analysisEvent) => inngest.send(analysisEvent))
    );
    return { endedStaleRuns: ended, ...dispatch };
  },
);
