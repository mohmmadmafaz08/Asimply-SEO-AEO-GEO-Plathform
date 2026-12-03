import { linkCheckBlocker, linkCheckPlanLimit, RUN_LIMITS } from '../limits.ts';
import { type GuardedRun, isEnded } from '../step-guard.ts';
import type { SiteWorkerDeps } from '../worker-deps.ts';
import { checkLinks } from './step.ts';
import { LINK_CHECK_LIMITS, type LinkCloseReason } from './types.ts';

// Link verification stage of a site crawl (stage verifying_links):
//   links-plan -> (durable delay, links-n)* -> links-close
// Durable sleeps space the steps by the crawl delay and wait out the confirmation interval, so no
// function blocks for 30 s. Decisions use only memoized step results, so a replay takes the same path.

export type LinkPhaseInput = {
  runId: string; seedUrl: string; instanceId: string; crawlDelayMs: number;
  /** Run start and the time of the last completed step (both from memoized results). */
  startAt: number; at: number;
};

export type LinkPhaseControl = {
  run: GuardedRun;
  sleep: (id: string, ms: number) => Promise<void>;
  stepsUsed: () => number;
};

export async function verifyLinks(deps: SiteWorkerDeps, input: LinkPhaseInput, control: LinkPhaseControl): Promise<'ended' | 'done'> {
  const tooSlow = input.crawlDelayMs > RUN_LIMITS.inlineDelayMaxMs;
  // A delay too long for in-step pauses still records the targets, then closes them as unchecked.
  const limit = tooSlow ? LINK_CHECK_LIMITS.maxTargets : linkCheckPlanLimit({
    stepsUsed: control.stepsUsed() + 1, elapsedMs: input.at - input.startAt,
    crawlDelayMs: input.crawlDelayMs, configured: LINK_CHECK_LIMITS.maxTargets,
  });
  const plan = await control.run('links-plan', async () => ({ planned: await deps.store.planLinkChecks(input.runId, limit), at: deps.now() }));
  if (isEnded(plan)) return 'ended';
  if (plan.planned === 0) return 'done';

  let reason: LinkCloseReason | null = tooSlow ? 'CRAWL_DELAY_TOO_LONG' : null;
  let left = plan.planned;
  let at = plan.at;
  let waitMs = input.crawlDelayMs;
  for (let index = 0; !reason; index += 1) {
    const blocker = linkCheckBlocker({ stepsUsed: control.stepsUsed(), elapsedMs: at - input.startAt, waitMs });
    if (blocker) {
      reason = blocker === 'step_limit' ? 'STEP_LIMIT' : 'TIME_LIMIT';
      break;
    }
    await control.sleep(`link-delay-${index}`, waitMs);
    const result = await control.run(`links-${index}`, () => checkLinks(deps, {
      runId: input.runId, seedUrl: input.seedUrl, leaseKey: `${input.instanceId}:links-${index}`,
      crawlDelayMs: input.crawlDelayMs, maxNew: Math.min(left, LINK_CHECK_LIMITS.targetsPerStep),
    }));
    if (isEnded(result)) return 'ended';
    left -= result.started;
    at = result.at;
    if (result.stop) reason = result.stop === 'rate_limited' ? 'RATE_LIMITED' : 'REQUEST_LIMIT';
    else if (result.pending > 0 && left > 0) waitMs = input.crawlDelayMs;
    else if (result.awaiting > 0) waitMs = Math.max(input.crawlDelayMs, result.confirmInMs ?? 0);
    else break;
  }
  const closed = await control.run('links-close', async () => ({ closed: await deps.store.closeLinkChecks(input.runId, reason ?? 'NOT_COMPLETED') }));
  return isEnded(closed) ? 'ended' : 'done';
}
