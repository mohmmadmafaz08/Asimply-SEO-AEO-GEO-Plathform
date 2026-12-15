import { NonRetriableError } from 'npm:inngest@4.27.0';
import { z } from 'npm:zod@4.6.7';
import { FirecrawlClient } from '../_shared/firecrawl.ts';
import { firecrawlBaseUrl } from '../_shared/firecrawl-endpoint.ts';
import { inngest } from '../_shared/inngest.ts';
import { fetchResponseHead, fetchVerified } from '../_shared/outbound.ts';
import { validatePublicWebsiteUrl } from '../_shared/public-website-url.ts';
import { getServiceSupabase } from '../_shared/supabase.ts';
import { AnalysisError, failureReason } from '../_shared/analysis/errors.ts';
import { ANALYSIS_REQUESTED_EVENT, dispatchPending } from '../_shared/analysis/dispatch.ts';
import { createSupabaseAnalysisStore } from '../_shared/analysis/supabase-store.ts';
import { markRunFailed, runAnalysis, type StepRunner } from '../_shared/analysis/worker.ts';
import { CRAWLER_USER_AGENT } from '../_shared/crawl/config.ts';
import { assertPublicDestination } from '../_shared/crawl/destination.ts';
import { LINK_CHECK_LIMITS } from '../_shared/crawl/links/types.ts';
import { buildPageRecord } from '../_shared/crawl/page-builder.ts';
import { createSupabaseSiteCrawlStore } from '../_shared/crawl/site-supabase-store.ts';
import { runSiteCrawl, type SiteStepRunner, type SiteWorkerDeps } from '../_shared/crawl/site-worker.ts';
import { failStaleCompetitorRuns } from '../_shared/competitors/supabase-store.ts';
import { reconcileSeo } from './seo-functions.ts';

const eventDataSchema = z.object({
  runId: z.string().uuid(),
  projectId: z.string().uuid(),
});

function firecrawl(): FirecrawlClient {
  const apiKey = Deno.env.get('FIRECRAWL_API_KEY')?.trim();
  if (!apiKey) {
    throw new AnalysisError('FIRECRAWL_NOT_CONFIGURED', 'Website fetching is not configured on the server.', false);
  }
  return new FirecrawlClient(apiKey, fetch, firecrawlBaseUrl(Deno.env.get('FIRECRAWL_API_URL')));
}

function siteDeps(): SiteWorkerDeps {
  return {
    store: createSupabaseSiteCrawlStore(),
    createFetcher: (scope) => (url, request) =>
      fetchVerified(url, { ...request, userAgent: CRAWLER_USER_AGENT, validateUrl: scope.assertFetchable }),
    createStatusFetcher: (scope) => async (url, method) => {
      const head = await fetchResponseHead(url, {
        method, userAgent: CRAWLER_USER_AGENT, validateUrl: scope.assertFetchable, timeoutMs: LINK_CHECK_LIMITS.requestTimeoutMs,
      });
      return { status: head.status, location: head.headers.get('location') ?? null };
    },
    scrape: (url) => firecrawl().scrapePage(url),
    assertPublicDestination: (url) => assertPublicDestination(url),
    extract: buildPageRecord,
    now: () => Date.now(),
    pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}

const runScopeSchema = z.object({ scope: z.enum(['homepage', 'site']) });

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
    // Site crawls stop themselves before 2 h (crawl/limits.ts); the reconciler ends anything older.
    timeouts: { start: '30m', finish: '2h' },
    onFailure: async ({ event, error }) => {
      const data = eventDataSchema.safeParse(event.data.event.data);
      if (!data.success) return;
      await markRunFailed(createSupabaseAnalysisStore(), data.data.runId, failureReason(error));
    },
  },
  async ({ event, step, attempt, runId: inngestRunId }) => {
    const data = eventDataSchema.safeParse(event.data);
    if (!data.success) throw new NonRetriableError('[INVALID_EVENT] The analysis event payload is invalid.');
    const runId = data.data.runId;
    const scope = await step.run('scope', async () => {
      const { data: row, error } = await getServiceSupabase().from('analysis_runs').select('scope').eq('id', runId).single();
      if (error) throw new Error(`load run scope failed: ${error.message}`.slice(0, 300));
      return runScopeSchema.parse(row).scope;
    });

    if (scope === 'site') {
      const runner: SiteStepRunner = {
        run: <T>(id: string, fn: () => Promise<T>) => step.run(id, fn) as unknown as Promise<T>,
        sleep: async (id: string, ms: number) => {
          await step.sleep(id, ms);
        },
      };
      return runSiteCrawl({ runId, attempt, instanceId: inngestRunId }, runner, siteDeps());
    }

    // Inngest returns step results as Jsonify<T>. Every worker step returns plain JSON
    // data, so the replayed value equals T (tests run the worker through a JSON round trip).
    const runner: StepRunner = {
      run: <T>(id: string, fn: () => Promise<T>) => step.run(id, fn) as unknown as Promise<T>,
    };
    return runAnalysis({ runId, attempt }, runner, {
      store: createSupabaseAnalysisStore(),
      scrape: (url) => firecrawl().scrape(url),
      validatePublicUrl: (url) => validatePublicWebsiteUrl(url),
      nonRetriable: (error: AnalysisError) => new NonRetriableError(error.message, { cause: error }),
    });
  },
);

// Reconciliation: re-sends outbox rows that were never delivered (for example when
// Inngest was unreachable at start time), ends runs that stopped progressing or exceeded the
// run time limit, and returns expired crawl leases to the frontier.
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
    const releasedLeases = await step.run('release-expired-leases', async () => {
      const { data, error } = await getServiceSupabase().rpc('release_expired_crawl_leases', { p_run_id: null });
      if (error) throw new Error(`release_expired_crawl_leases failed: ${error.message}`.slice(0, 300));
      return z.number().int().parse(data ?? 0);
    });
    const dispatch = await step.run('dispatch-pending', () =>
      dispatchPending(store, (analysisEvent) => inngest.send(analysisEvent))
    );
    const seo = await step.run('fail-stale-gsc-syncs', () => reconcileSeo());
    const endedStaleCompetitorRuns = await step.run('fail-stale-competitor-runs', () => failStaleCompetitorRuns());
    return { endedStaleRuns: ended, releasedLeases, ...dispatch, ...seo, endedStaleCompetitorRuns };
  },
);
