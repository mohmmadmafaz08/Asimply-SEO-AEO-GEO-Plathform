import { fromStoredRobots } from '../site-store.ts';
import { createCrawlScope } from '../scope.ts';
import type { SiteWorkerDeps } from '../worker-deps.ts';
import { resolveCheck } from './classify.ts';
import { observeLink } from './observe.ts';
import { OutboundError } from '../../outbound.ts';
import { LINK_CHECK_LIMITS, type LinkCheckStatus, type StatusFetch } from './types.ts';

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
class LinkCheckLost extends Error {}

/** Worst case of one observation: every request timing out, with the crawl delay between them. */
function observationWorstMs(crawlDelayMs: number): number {
  const requests = LINK_CHECK_LIMITS.requestsPerObservation;
  return requests * (LINK_CHECK_LIMITS.requestTimeoutMs + crawlDelayMs + LINK_CHECK_LIMITS.sendWindowMs);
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

/**
 * The time the granting request was made (the send window starts there), or null when the budget is
 * spent; waits out the crawl delay; throws once link verification was stopped.
 */
async function passGate(deps: SiteWorkerDeps, input: LinkStepInput, checkId: string): Promise<number | null> {
  for (let waits = 0; waits <= MAX_GATE_WAITS; waits += 1) {
    const asked = deps.now();
    const gate = await deps.store.beginLinkRequest(input.runId, checkId, input.leaseKey);
    if (gate.kind === 'send') return asked;
    if (gate.kind === 'budget') return null;
    if (gate.kind === 'stopped') throw new LinkVerificationStopped();
    if (gate.kind === 'lost') throw new LinkCheckLost();
    await deps.pause(Math.min(gate.waitMs, input.crawlDelayMs + LINK_CHECK_LIMITS.sendWindowMs));
  }
  throw new Error('The crawl delay gate kept refusing the request');
}

/**
 * Authorization plus a write deadline. The window starts before the authorization is requested, so
 * a worker paused anywhere after it (receiving the answer, resolving, connecting) cannot write late:
 * the fetcher refuses, and the request asks for a fresh authorization (the expired one stays counted).
 */
function windowedRequests(deps: SiteWorkerDeps, input: LinkStepInput, checkId: string, statusFetch: StatusFetch) {
  let writeBy: number | undefined;
  const authorize = async (): Promise<boolean> => {
    const asked = await passGate(deps, input, checkId);
    if (asked !== null) writeBy = asked + LINK_CHECK_LIMITS.sendWindowMs;
    return asked !== null;
  };
  const fetch: StatusFetch = async (url, method) => {
    for (let retry = 0; ; retry += 1) {
      try {
        return await statusFetch(url, method, { writeBy });
      } catch (error) {
        if (!(error instanceof OutboundError && error.code === 'SEND_WINDOW_EXPIRED')) throw error;
        // An unsent request says nothing about the website: it is never recorded as an observation.
        // A worker that keeps missing its window fails the step; the retry resumes the held check.
        if (retry >= LINK_CHECK_LIMITS.sendWindowRetries || !(await authorize())) {
          throw new Error('The link request could not be sent within its authorized window');
        }
      }
    }
  };
  return { authorize, fetch };
}

export async function checkLinks(deps: SiteWorkerDeps, input: LinkStepInput): Promise<LinkStepResult> {
  const scope = createCrawlScope(input.seedUrl);
  const robotsAllows = await robotsLookup(deps, input.runId);
  const statusFetch = deps.createStatusFetcher(scope);
  const startedAt = deps.now();
  for (let n = 0; n < LINK_CHECK_LIMITS.targetsPerStep; n += 1) {
    if (n > 0 && deps.now() - startedAt + observationWorstMs(input.crawlDelayMs) > LINK_CHECK_LIMITS.stepMaxMs) break;
    const check = await deps.store.claimLinkCheck(input.runId, input.leaseKey);
    if (!check) break;
    const requests = windowedRequests(deps, input, check.id, statusFetch);
    let observation;
    try {
      observation = await observeLink({
        url: check.url, scope, robotsAllows, fetch: requests.fetch, pause: deps.pause, crawlDelayMs: input.crawlDelayMs,
        beginRequest: requests.authorize,
      });
    } catch (error) {
      // Stopped meanwhile: nothing is recorded; closing the run's checks ends this one too.
      if (error instanceof LinkVerificationStopped) break;
      // A duplicate execution finished this check: its observation is the one kept.
      if (error instanceof LinkCheckLost) continue;
      throw error;
    }
    const record = resolveCheck({ outcome: check.previous, finalUrl: check.previousFinalUrl }, observation);
    await deps.store.recordLinkCheck(input.runId, check.id, input.leaseKey, check.observations, record);
  }
  return { ...(await deps.store.linkCheckStatus(input.runId)), at: deps.now() };
}
