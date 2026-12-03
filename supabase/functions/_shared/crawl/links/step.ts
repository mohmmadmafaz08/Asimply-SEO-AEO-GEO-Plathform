import { fromStoredRobots } from '../site-store.ts';
import { createCrawlScope } from '../scope.ts';
import type { SiteWorkerDeps } from '../worker-deps.ts';
import { resolveCheck } from './classify.ts';
import { observeLink } from './observe.ts';
import { LINK_CHECK_LIMITS, type LinkCheckStatus } from './types.ts';

// One link step: claims checks under its lease key (a retried step resumes the same check), observes
// each with the crawl delay between all requests, and records each observation once. Returns counts
// only. A 429 or a spent request budget ends the step and, in the coordinator, link verification.

export type LinkStepInput = { runId: string; seedUrl: string; leaseKey: string; crawlDelayMs: number; maxNew: number };

export type LinkStepResult = LinkCheckStatus & {
  started: number;
  stop: 'rate_limited' | 'request_limit' | null;
  at: number;
};

/** Worst case of one observation: every request timing out, with the crawl delay between them. */
function observationWorstMs(crawlDelayMs: number): number {
  const requests = LINK_CHECK_LIMITS.requestsPerObservation;
  return requests * LINK_CHECK_LIMITS.requestTimeoutMs + (requests - 1) * crawlDelayMs;
}

async function robotsLookup(deps: SiteWorkerDeps, runId: string) {
  // Only policies stored during this run: the link phase never fetches robots.txt itself.
  const policies = (await deps.store.loadRobots(runId)).map(fromStoredRobots);
  return async (url: string): Promise<'allowed' | 'blocked' | 'unknown'> => {
    const policy = policies.find((candidate) => candidate.origin === new URL(url).origin);
    if (!policy) return 'unknown';
    return policy.isAllowed(url) ? 'allowed' : 'blocked';
  };
}

export async function checkLinks(deps: SiteWorkerDeps, input: LinkStepInput): Promise<LinkStepResult> {
  const scope = createCrawlScope(input.seedUrl);
  const robotsAllows = await robotsLookup(deps, input.runId);
  const fetch = deps.createStatusFetcher(scope);
  const startedAt = deps.now();
  let sentAny = false;
  let started = 0;
  let stop: LinkStepResult['stop'] = null;
  for (let n = 0; n < LINK_CHECK_LIMITS.targetsPerStep && !stop; n += 1) {
    const elapsed = deps.now() - startedAt;
    if (n > 0 && elapsed + input.crawlDelayMs + observationWorstMs(input.crawlDelayMs) > LINK_CHECK_LIMITS.stepMaxMs) break;
    const check = await deps.store.claimLinkCheck(input.runId, input.leaseKey, started < input.maxNew);
    if (!check) break;
    if (check.observations === 0) started += 1;
    let sentForCheck = 0;
    const observation = await observeLink({
      url: check.url, scope, robotsAllows, fetch, pause: deps.pause, crawlDelayMs: input.crawlDelayMs,
      beginRequest: async () => {
        // The previous check's last request and this one's first are spaced like any other pair.
        if (sentAny && sentForCheck === 0) await deps.pause(input.crawlDelayMs);
        const allowed = await deps.store.beginLinkRequest(input.runId, check.id, input.leaseKey);
        if (allowed) {
          sentForCheck += 1;
          sentAny = true;
        }
        return allowed;
      },
    });
    const record = resolveCheck(check.previous, observation);
    await deps.store.recordLinkCheck(input.runId, check.id, input.leaseKey, record);
    if (record.observation.outcome === 'rate_limited') stop = 'rate_limited';
    if (observation.refused === 'budget') stop = 'request_limit';
  }
  const status = await deps.store.linkCheckStatus(input.runId);
  return { ...status, started, stop, at: deps.now() };
}
