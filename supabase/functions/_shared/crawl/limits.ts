// Execution limits for one site crawl, which runs as a single Inngest function run.
// Inngest (docs, 2026-11-30): at most 1,000 steps per run; the function's finish timeout is 2 h.
// Each fetch attempt costs two steps (a durable crawl-delay sleep and the page step).

export const RUN_LIMITS = {
  maxSteps: 1000,
  /** start, discover. */
  fixedSteps: 2,
  /** close frontier, summarize, finish, plus one spare. */
  finalizeSteps: 4,
  /** Spare steps for retried URLs and backoff sleeps beyond the plan. */
  recoverySteps: 30,
  stepsPerAttempt: 2,
  finishTimeoutMs: 2 * 60 * 60_000,
  /** Time kept for finalization, and as margin before Inngest's finish timeout. */
  finalizeReserveMs: 10 * 60_000,
  /**
   * Worst case for one page step without its in-step pause: server-source request (15 s), Firecrawl
   * (45 s), HTML extraction of up to 2 MB twice and the database calls.
   */
  pageStepWorstMs: 90_000,
  /** Typical page step, used only to plan the reported limit; the hard stop uses the worst case. */
  pageStepTypicalMs: 15_000,
  /** Crawl delays up to this are also waited inside the page step, between its two requests. */
  inlineDelayMaxMs: 15_000,
  /** Temporary hard ceiling (database enforces it too). */
  pageCeiling: 300,
  /** The failure ratio is only judged after this many completed pages. */
  minSampleForFailureRatio: 5,
  maxFailureRatio: 0.5,
  /** Transient provider errors in a row (across URLs) that mean the provider is unavailable. */
  maxConsecutiveProviderErrors: 5,
} as const;

export type PlannedLimit = { limit: number; boundBy: 'page_limit' | 'ceiling' | 'steps' | 'time' };

/** Waiting per attempt: the durable sleep, plus the in-step pause when the source is requested. */
function waitPerAttemptMs(crawlDelayMs: number): number {
  return crawlDelayMs + (crawlDelayMs <= RUN_LIMITS.inlineDelayMaxMs ? crawlDelayMs : 0);
}

/** The page limit this run can actually reach, from its reservation, steps and remaining time. */
export function plannedPageLimit(input: { pageLimit: number; crawlDelayMs: number; elapsedMs: number }): PlannedLimit {
  const stepCapacity = Math.floor(
    (RUN_LIMITS.maxSteps - RUN_LIMITS.fixedSteps - RUN_LIMITS.finalizeSteps - RUN_LIMITS.recoverySteps) / RUN_LIMITS.stepsPerAttempt,
  );
  const remainingMs = RUN_LIMITS.finishTimeoutMs - RUN_LIMITS.finalizeReserveMs - input.elapsedMs;
  const timeCapacity = Math.max(0, Math.floor(remainingMs / (waitPerAttemptMs(input.crawlDelayMs) + RUN_LIMITS.pageStepTypicalMs)));
  const candidates: PlannedLimit[] = [
    { limit: input.pageLimit, boundBy: 'page_limit' },
    { limit: RUN_LIMITS.pageCeiling, boundBy: 'ceiling' },
    { limit: stepCapacity, boundBy: 'steps' },
    { limit: timeCapacity, boundBy: 'time' },
  ];
  return candidates.reduce((smallest, candidate) => (candidate.limit < smallest.limit ? candidate : smallest));
}

// Link verification (M4.5b) runs after fetching: a durable delay and a link step per round.
const LINK_STEPS_PER_ROUND = 2;
/** Worst case for one target: two observations, each a durable delay plus a step. */
const LINK_STEPS_PER_TARGET_WORST = 4;
/** Worst case for one link step: its in-step budget plus the in-flight observation and database calls. */
const LINK_STEP_WORST_MS = 130_000;
/** Typical observation (one or two status requests), used only for planning. */
const LINK_OBSERVATION_TYPICAL_MS = 2_000;

/** Targets the remaining steps and time can verify, keeping room for every confirmation. */
export function linkCheckPlanLimit(input: { stepsUsed: number; elapsedMs: number; crawlDelayMs: number; configured: number }): number {
  // Redirect hops and GET fallbacks are spaced inside the step, so the delay must fit in one.
  if (input.crawlDelayMs > RUN_LIMITS.inlineDelayMaxMs) return 0;
  const stepCapacity = Math.floor(
    (RUN_LIMITS.maxSteps - input.stepsUsed - RUN_LIMITS.finalizeSteps - 1) / LINK_STEPS_PER_TARGET_WORST,
  );
  const remainingMs = RUN_LIMITS.finishTimeoutMs - RUN_LIMITS.finalizeReserveMs - input.elapsedMs;
  const timeCapacity = Math.floor(remainingMs / (2 * (input.crawlDelayMs + LINK_OBSERVATION_TYPICAL_MS)));
  return Math.max(0, Math.min(input.configured, stepCapacity, timeCapacity));
}

/** Whether another link round (delay and step) still fits, with worst-case costs. */
export function linkCheckBlocker(input: { stepsUsed: number; elapsedMs: number; waitMs: number }): 'step_limit' | 'time_limit' | null {
  if (input.stepsUsed + LINK_STEPS_PER_ROUND + RUN_LIMITS.finalizeSteps > RUN_LIMITS.maxSteps) return 'step_limit';
  const needed = input.elapsedMs + input.waitMs + LINK_STEP_WORST_MS + RUN_LIMITS.finalizeReserveMs;
  return needed > RUN_LIMITS.finishTimeoutMs ? 'time_limit' : null;
}

/** Whether another fetch attempt still fits; checked before every attempt with worst-case costs. */
export function attemptBlocker(input: { stepsUsed: number; elapsedMs: number; crawlDelayMs: number }): 'step_limit' | 'time_limit' | null {
  if (input.stepsUsed + RUN_LIMITS.stepsPerAttempt + RUN_LIMITS.finalizeSteps > RUN_LIMITS.maxSteps) return 'step_limit';
  const needed = input.elapsedMs + waitPerAttemptMs(input.crawlDelayMs) + RUN_LIMITS.pageStepWorstMs + RUN_LIMITS.finalizeReserveMs;
  return needed > RUN_LIMITS.finishTimeoutMs ? 'time_limit' : null;
}
