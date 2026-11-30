import { RunFinishedError } from '../analysis/store.ts';
import { discover, type DiscoverResult } from './discover-step.ts';
import { attemptBlocker, RUN_LIMITS } from './limits.ts';
import { processNextUrl } from './page-step.ts';
import type { StopReason } from './site-store.ts';
import type { SiteWorkerDeps } from './worker-deps.ts';

export type { SiteWorkerDeps } from './worker-deps.ts';

// Site crawl coordinator: one Inngest function run per crawl.
//   start -> discover -> (durable crawl-delay sleep, page step)* -> close -> summarize -> finish
// Every step is idempotent and returns a few fields; the database holds all state. Step ids are
// deterministic (decisions use only memoized step results), so a replay takes the same path.

export type SiteStepRunner = {
  run<T>(id: string, fn: () => Promise<T>): Promise<T>;
  sleep(id: string, ms: number): Promise<void>;
};

export type CrawlStop = StopReason | 'too_many_failures';

export type SiteCrawlResult = {
  outcome: 'succeeded' | 'failed' | 'ended';
  code?: string;
  pages: number;
  stop: CrawlStop | null;
  stepsUsed: number;
};

type Ended = { ended: true };

/** A finished run (cancelled, reaped, ended elsewhere) turns any step into a clean stop. */
function guarded<T>(fn: () => Promise<T>): () => Promise<T | Ended> {
  return async () => {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof RunFinishedError) return { ended: true };
      throw error;
    }
  };
}

const isEnded = (value: unknown): value is Ended =>
  typeof value === 'object' && value !== null && (value as Ended).ended === true;

type LoopState = {
  fetched: number; completed: number; pageFailures: number; consecutiveProviderErrors: number;
  stop: CrawlStop | null; providerCode?: string; at: number; ended: boolean;
};

export async function runSiteCrawl(
  input: { runId: string; attempt: number; instanceId: string },
  step: SiteStepRunner,
  deps: SiteWorkerDeps,
): Promise<SiteCrawlResult> {
  const { runId } = input;
  let stepsUsed = 0;
  const run = <T>(id: string, fn: () => Promise<T>) => {
    stepsUsed += 1;
    return step.run(id, guarded(fn));
  };
  const ended = (): SiteCrawlResult => ({ outcome: 'ended', pages: 0, stop: null, stepsUsed });

  const start = await run('start', async () => {
    await deps.store.transition(runId, 'running', 'discovering');
    return { at: deps.now() };
  });
  if (isEnded(start)) return ended();

  const plan: DiscoverResult | Ended = await run('discover', () => discover(deps, runId, start.at));
  if (isEnded(plan)) return ended();
  if (!plan.ok) {
    const failed = await run('fail', () => deps.store.transition(runId, 'failed', 'failed', plan.code, plan.message));
    return isEnded(failed) ? ended() : { outcome: 'failed', code: plan.code, pages: 0, stop: null, stepsUsed };
  }
  const state: LoopState = { fetched: 0, completed: 0, pageFailures: 0, consecutiveProviderErrors: 0, stop: null, at: start.at, ended: false };
  let waitMs = plan.crawlDelayMs;
  for (let index = 0, more = true; more && state.fetched < plan.plannedLimit; index += 1) {
    const blocker = attemptBlocker({ stepsUsed, elapsedMs: state.at - start.at, crawlDelayMs: waitMs });
    if (blocker) {
      state.stop = blocker;
      break;
    }
    stepsUsed += 1;
    await step.sleep(`delay-${index}`, waitMs);
    const result = await run(`page-${index}`, () =>
      processNextUrl(deps, { runId, seedUrl: plan.seedUrl, leaseKey: `${input.instanceId}:page-${index}`, attempt: input.attempt, crawlDelayMs: plan.crawlDelayMs }));
    if (isEnded(result) || result.kind === 'ended') return ended();
    state.at = result.at;
    more = result.more && result.kind !== 'empty';
    waitMs = plan.crawlDelayMs;
    if (result.kind === 'saved') Object.assign(state, { fetched: state.fetched + 1, completed: state.completed + 1, consecutiveProviderErrors: 0 });
    if (result.kind === 'page_failed') Object.assign(state, { completed: state.completed + 1, pageFailures: state.pageFailures + 1, consecutiveProviderErrors: 0 });
    if (result.kind === 'page_retry') state.consecutiveProviderErrors = 0;
    if (result.kind === 'transient') {
      state.consecutiveProviderErrors += 1;
      waitMs = Math.max(plan.crawlDelayMs, result.retryAfterMs ?? 0);
      if (state.consecutiveProviderErrors >= RUN_LIMITS.maxConsecutiveProviderErrors) state.stop = 'provider_unavailable';
    }
    if (result.kind === 'provider_stop') Object.assign(state, { stop: 'provider_unavailable', providerCode: result.code });
    if (state.completed >= RUN_LIMITS.minSampleForFailureRatio && state.pageFailures / state.completed > RUN_LIMITS.maxFailureRatio) {
      state.stop = 'too_many_failures';
    }
    if (state.stop) break;
  }
  return finalize(runId, state, run, deps, () => stepsUsed);
}

async function finalize(
  runId: string,
  state: LoopState,
  run: <T>(id: string, fn: () => Promise<T>) => Promise<T | Ended>,
  deps: SiteWorkerDeps,
  stepsUsed: () => number,
): Promise<SiteCrawlResult> {
  // Failing runs end straight from fetching: unattempted URLs stay pending (honest), leases close.
  const closed = await run('close', async () => {
    const counts = await deps.store.counts(runId);
    const code = state.stop === 'too_many_failures' ? 'TOO_MANY_PAGE_FAILURES'
      : counts.fetched === 0 ? state.providerCode ?? (state.stop === 'provider_unavailable' ? 'PROVIDER_UNAVAILABLE' : 'NO_PAGES_FETCHED')
      : null;
    if (code) {
      await deps.store.transition(runId, 'failed', 'failed', code, failureMessage(code));
      return { failed: true as const, code, pages: counts.fetched };
    }
    if (state.stop && state.stop !== 'too_many_failures') await deps.store.skipPending(runId, state.stop);
    await deps.store.transition(runId, 'running', 'verifying_links');
    return { failed: false as const, pages: counts.fetched };
  });
  if (isEnded(closed)) return { outcome: 'ended', pages: 0, stop: state.stop, stepsUsed: stepsUsed() };
  if (closed.failed) return { outcome: 'failed', code: closed.code, pages: closed.pages, stop: state.stop, stepsUsed: stepsUsed() };

  // Link verification and site rules arrive in M4.5; the stage records that none were run.
  const summarized = await run('summarize', async () => {
    await deps.store.transition(runId, 'running', 'aggregating');
    await deps.store.writeSummary(runId);
    return { done: true };
  });
  if (isEnded(summarized)) return { outcome: 'ended', pages: 0, stop: state.stop, stepsUsed: stepsUsed() };

  const finished = await run('finish', async () => {
    await deps.store.transition(runId, 'running', 'saving');
    await deps.store.transition(runId, 'succeeded', 'completed');
    const counts = await deps.store.counts(runId);
    return { pages: counts.fetched };
  });
  if (isEnded(finished)) return { outcome: 'ended', pages: 0, stop: state.stop, stepsUsed: stepsUsed() };
  return { outcome: 'succeeded', pages: finished.pages, stop: state.stop, stepsUsed: stepsUsed() };
}

function failureMessage(code: string): string {
  switch (code) {
    case 'TOO_MANY_PAGE_FAILURES': return 'More than half of the crawled pages could not be fetched.';
    case 'PROVIDER_UNAVAILABLE': return 'The page provider kept failing, so the crawl was stopped.';
    case 'NO_PAGES_FETCHED': return 'No page of the website could be fetched.';
    default: return `The page provider refused the request (${code}).`;
  }
}
