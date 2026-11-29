import { normalizeWebsiteDomain } from '../domains.ts';
import { buildVerifiedHomepageUrl } from '../start-analysis.ts';
import { AnalysisError, firecrawlReceivedRequest, toAnalysisError } from './errors.ts';
import { evaluatePage, type Finding } from './rules.ts';
import { buildPageSnapshot, type PageSnapshot, type ScrapedPage } from './snapshot.ts';
import { type AnalysisStore, RunFinishedError } from './store.ts';

/** The subset of Inngest's `step` the worker uses. Completed steps are memoized by Inngest. */
export type StepRunner = {
  run<T>(id: string, fn: () => Promise<T>): Promise<T>;
};

export type WorkerDeps = {
  store: AnalysisStore;
  scrape: (url: string) => Promise<ScrapedPage & { creditsUsed: number | null }>;
  validatePublicUrl: (url: string) => Promise<string>;
  /** Wraps an error so Inngest stops retrying (NonRetriableError in production). */
  nonRetriable: (error: AnalysisError) => Error;
};

export type WorkerResult =
  | { outcome: 'succeeded'; pageId: string; findings: number }
  | { outcome: 'skipped'; reason: 'run_finished' };

function fail(deps: WorkerDeps, error: unknown): never {
  const analysisError = toAnalysisError(error);
  throw analysisError.retryable ? analysisError : deps.nonRetriable(analysisError);
}

function sameSite(a: string, b: string): boolean {
  const strip = (host: string) => normalizeWebsiteDomain(host).replace(/^www\./, '');
  return strip(new URL(a).hostname) === strip(new URL(b).hostname);
}

async function fetchHomepage(
  deps: WorkerDeps,
  runId: string,
  attempt: number,
): Promise<{ pageId: string; snapshot: PageSnapshot }> {
  const target = await deps.store.loadTarget(runId);
  if (target.archived) fail(deps, new AnalysisError('PROJECT_ARCHIVED', 'The project was archived.', false));
  if (!target.verified) {
    fail(deps, new AnalysisError('WEBSITE_NOT_VERIFIED', 'Website ownership is no longer verified.', false));
  }
  let url: string;
  try {
    url = await deps.validatePublicUrl(buildVerifiedHomepageUrl(target.normalizedUrl, target.domain));
  } catch (error) {
    fail(deps, error);
  }

  // A previous attempt may have saved the page after the provider call succeeded.
  // Reusing it avoids paying for the same Firecrawl request twice.
  const existing = await deps.store.findPage(runId, url);
  if (existing) return { pageId: existing.id, snapshot: existing.snapshot };

  const usageKey = `firecrawl:scrape:${runId}:${url}:attempt-${attempt}`;
  let scraped: Awaited<ReturnType<WorkerDeps['scrape']>>;
  try {
    scraped = await deps.scrape(url);
  } catch (error) {
    if (firecrawlReceivedRequest(error)) await deps.store.recordFailedRequest(runId, usageKey);
    fail(deps, error);
  }
  if (scraped.finalUrl && !sameSite(scraped.finalUrl, url)) {
    await deps.store.recordFailedRequest(runId, usageKey);
    fail(deps, new AnalysisError('REDIRECTED_OFF_SITE', 'The homepage redirected outside the verified domain.', false));
  }
  const snapshot = buildPageSnapshot(scraped, url);
  const pageId = await deps.store.savePage(runId, url, snapshot, scraped.creditsUsed, usageKey);
  return { pageId, snapshot };
}

/**
 * Runs one homepage analysis. Every step is safe to retry: state transitions are
 * idempotent, pages are keyed by (run, url) and findings are replaced per page.
 */
export async function runAnalysis(
  input: { runId: string; attempt: number },
  step: StepRunner,
  deps: WorkerDeps,
): Promise<WorkerResult> {
  const { runId } = input;
  const started = await step.run('start', async () => {
    try {
      await deps.store.transition(runId, 'running', 'fetching');
      return true;
    } catch (error) {
      if (error instanceof RunFinishedError) return false;
      throw error;
    }
  });
  if (!started) return { outcome: 'skipped', reason: 'run_finished' };

  // If the run is ended while in progress (stale-run reaper), stop without retrying.
  const guarded = <T>(fn: () => Promise<T>) => async (): Promise<T> => {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof RunFinishedError) {
        throw deps.nonRetriable(new AnalysisError('RUN_ENDED', 'The analysis was ended before it finished.', false));
      }
      throw error;
    }
  };

  const page = await step.run('fetch-homepage', guarded(() => fetchHomepage(deps, runId, input.attempt)));

  const findings: Finding[] = await step.run('analyse', guarded(async () => {
    await deps.store.transition(runId, 'running', 'analysing');
    return evaluatePage(page.snapshot);
  }));

  const saved = await step.run('save-results', guarded(async () => {
    await deps.store.transition(runId, 'running', 'saving');
    return deps.store.replaceFindings(runId, page.pageId, findings);
  }));

  await step.run('complete', guarded(() => deps.store.transition(runId, 'succeeded', 'completed')));
  return { outcome: 'succeeded', pageId: page.pageId, findings: saved };
}

/** Marks a run failed after Inngest exhausted its retries. Ignores runs that already finished. */
export async function markRunFailed(store: AnalysisStore, runId: string, reason: { code: string; message: string }) {
  try {
    await store.transition(runId, 'failed', 'failed', reason.code, reason.message);
  } catch (error) {
    if (!(error instanceof RunFinishedError)) throw error;
  }
}
