import { COMPETITOR_LIMITS } from './limits.ts';

// Politeness and budget for one competitor: one request at a time, at least the delay between the end of one request
// and the start of the next, a fixed number of requests and a wall-clock deadline. A request starts only when its full
// timeout still fits before the deadline, so a crawl never runs past its budget waiting on the network.

export type StopReason = 'time_limit' | 'request_limit';

export class CompetitorLimitError extends Error {
  constructor(readonly reason: StopReason) {
    super(reason === 'time_limit' ? 'The competitor time budget is used up' : 'The competitor request budget is used up');
    this.name = 'CompetitorLimitError';
  }
}

export type Clock = { now: () => number; sleep: (ms: number) => Promise<void> };

/** Plain JSON, so a later step of the same crawl continues with the same budget, delay and deadline. */
export type GateState = { deadline: number; count: number; lastEnd: number | null; delay: number; stop: StopReason | null };

export type GateLimits = { maxRequests: number; maxTotalMs: number; requestTimeoutMs: number; minDelayMs: number };

export type RequestGate = {
  /** Runs one request after the delay; throws CompetitorLimitError instead when the budget or time would be exceeded. */
  run: <T>(work: (timeoutMs: number) => Promise<T>) => Promise<T>;
  /** robots.txt may ask for a longer delay; it is never shortened. */
  raiseDelay: (ms: number) => void;
  /** Whether another request could start now; a refusal is recorded as the stop reason. */
  checkBudget: () => StopReason | null;
  stopReason: () => StopReason | null;
  requests: () => number;
  delayMs: () => number;
  state: () => GateState;
};

const DEFAULT_LIMITS: GateLimits = {
  maxRequests: COMPETITOR_LIMITS.maxRequests,
  maxTotalMs: COMPETITOR_LIMITS.maxTotalMs,
  requestTimeoutMs: COMPETITOR_LIMITS.requestTimeoutMs,
  minDelayMs: COMPETITOR_LIMITS.minDelayMs,
};

export function createRequestGate(clock: Clock, limits: GateLimits = DEFAULT_LIMITS, before?: GateState): RequestGate {
  const deadline = before?.deadline ?? clock.now() + limits.maxTotalMs;
  let delay = before?.delay ?? limits.minDelayMs;
  let count = before?.count ?? 0;
  let lastEnd = before?.lastEnd ?? null;
  let stop = before?.stop ?? null;
  let tail: Promise<unknown> = Promise.resolve();

  const waitMs = () => (lastEnd === null ? 0 : Math.max(0, lastEnd + delay - clock.now()));
  const blocker = (): StopReason | null => {
    if (count >= limits.maxRequests) return 'request_limit';
    return clock.now() + waitMs() + limits.requestTimeoutMs > deadline ? 'time_limit' : null;
  };

  const checkBudget = (): StopReason | null => {
    const blocked = blocker();
    if (blocked) stop ??= blocked;
    return blocked;
  };

  const runOne = async <T>(work: (timeoutMs: number) => Promise<T>): Promise<T> => {
    const blocked = checkBudget();
    if (blocked) throw new CompetitorLimitError(blocked);
    const wait = waitMs();
    if (wait > 0) await clock.sleep(wait);
    count += 1;
    try {
      return await work(limits.requestTimeoutMs);
    } finally {
      lastEnd = clock.now();
    }
  };

  return {
    run: <T>(work: (timeoutMs: number) => Promise<T>): Promise<T> => {
      // Calls are chained, so even concurrent callers send one request at a time.
      const next = tail.then(() => runOne(work));
      tail = next.catch(() => undefined);
      return next;
    },
    raiseDelay: (ms) => {
      if (Number.isFinite(ms) && ms > delay) delay = ms;
    },
    checkBudget,
    stopReason: () => stop,
    requests: () => count,
    delayMs: () => delay,
    state: () => ({ deadline, count, lastEnd, delay, stop }),
  };
}
