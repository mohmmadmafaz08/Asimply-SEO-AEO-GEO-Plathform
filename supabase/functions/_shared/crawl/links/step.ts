import { fromStoredRobots } from '../site-store.ts';
import { createCrawlScope } from '../scope.ts';
import type { SiteWorkerDeps } from '../worker-deps.ts';
import { resolveCheck } from './classify.ts';
import { observeLink } from './observe.ts';
import { LINK_CHECK_LIMITS, type LinkCheckStatus } from './types.ts';

// One link step: claims checks under its lease key (a retried or duplicate step resumes the same
// check), observes each, and records each observation once. The database gates every request:
// it enforces the crawl delay since the run's last request (surviving crashes, retries and
// concurrent duplicates), the request budget, and a persisted stop (a recorded 429). The result is
// the database's view of the remaining work, so a lost step result changes nothing.

export type LinkStepInput = { runId: string; seedUrl: string; leaseKey: string; crawlDelayMs: number };

export type LinkStepResult = LinkCheckStatus & { at: number };

/** Gate waits before giving up on one request (each wait is at most the crawl delay). */
const MAX_GATE_WAITS = 5;

class LinkVerificationStopped extends Error {}

/** Worst case of one observation: every request timing out, with the crawl delay between them. */
function observationWorstMs(crawlDelayMs: number): number {
  const requests = LINK_CHECK_LIMITS.requestsPerObservation;
  return requests * LINK_CHECK_LIMITS.requestTimeoutMs + requests * crawlDelayMs;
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

/** True to send, false when the budget is spent; waits out the crawl delay; throws once stopped. */
async function passGate(deps: SiteWorkerDeps, input: LinkStepInput, checkId: string): Promise<boolean> {
  for (let waits = 0; waits <= MAX_GATE_WAITS; waits += 1) {
    const gate = await deps.store.beginLinkRequest(input.runId, checkId, input.leaseKey);
    if (gate.kind === 'send') return true;
    if (gate.kind === 'budget') return false;
    if (gate.kind === 'stopped') throw new LinkVerificationStopped();
    await deps.pause(Math.min(gate.waitMs, input.crawlDelayMs));
  }
  throw new Error('The crawl delay gate kept refusing the request');
}

export async function checkLinks(deps: SiteWorkerDeps, input: LinkStepInput): Promise<LinkStepResult> {
  const scope = createCrawlScope(input.seedUrl);
  const robotsAllows = await robotsLookup(deps, input.runId);
  const fetch = deps.createStatusFetcher(scope);
  const startedAt = deps.now();
  for (let n = 0; n < LINK_CHECK_LIMITS.targetsPerStep; n += 1) {
    if (n > 0 && deps.now() - startedAt + observationWorstMs(input.crawlDelayMs) > LINK_CHECK_LIMITS.stepMaxMs) break;
    const check = await deps.store.claimLinkCheck(input.runId, input.leaseKey);
    if (!check) break;
    let observation;
    try {
      observation = await observeLink({
        url: check.url, scope, robotsAllows, fetch, pause: deps.pause, crawlDelayMs: input.crawlDelayMs,
        beginRequest: () => passGate(deps, input, check.id),
      });
    } catch (error) {
      // Stopped meanwhile: nothing is recorded; closing the run's checks ends this one too.
      if (error instanceof LinkVerificationStopped) break;
      throw error;
    }
    const record = resolveCheck({ outcome: check.previous, finalUrl: check.previousFinalUrl }, observation);
    await deps.store.recordLinkCheck(input.runId, check.id, input.leaseKey, check.observations, record);
  }
  return { ...(await deps.store.linkCheckStatus(input.runId)), at: deps.now() };
}
