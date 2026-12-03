// M4.5b internal link verification: shared types and limits.

export const LINK_CHECK_LIMITS = {
  /** Targets one run may check (analysis_crawl_configs.link_check_limit may be lower). */
  maxTargets: 200,
  /** Redirect hops followed per observation; every hop is re-checked for scope, robots and DNS. */
  maxRedirects: 3,
  /** HEAD for each hop plus one GET fallback. */
  requestsPerObservation: 5,
  requestTimeoutMs: 8_000,
  /** A 404/410 is confirmed only by a second observation at least this long after the first. */
  confirmAfterMs: 30_000,
  /** Targets one step may start (it may also take confirmations that are due). */
  targetsPerStep: 10,
  /** A step starts another target only if its worst case still ends within this time. */
  stepMaxMs: 100_000,
} as const;

export type HttpMethod = 'HEAD' | 'GET';

/** Status and Location of one response; redirects are never followed by the fetcher. */
export type StatusFetch = (url: string, method: HttpMethod) => Promise<{ status: number; location: string | null }>;

export type LinkRequest = { method: 'head' | 'get'; status: number | null; error: string | null };

/** What one observation saw. Refused: the request was never sent (or the next hop was not). */
export type LinkObservation = {
  method: 'head' | 'get' | null;
  status: number | null;
  /** The last HEAD status, kept when a GET fallback answered differently. */
  head_status: number | null;
  final_url: string | null;
  hops: number;
  error: string | null;
  refused: 'robots' | 'robots_unknown' | 'scope' | 'budget' | null;
  requests: LinkRequest[];
};

/** Classification of one observation; broken_candidate still needs confirmation. */
export type ObservationOutcome =
  | 'reachable' | 'redirected' | 'broken_candidate' | 'access_restricted' | 'rate_limited'
  | 'temporarily_unreachable' | 'robots_blocked' | 'out_of_scope' | 'budget_skipped' | 'unchecked' | 'inconclusive';

/** Final outcome of a check (analysis_url_checks.outcome). */
export type LinkCheckOutcome = Exclude<ObservationOutcome, 'broken_candidate'> | 'confirmed_broken';

/** Why open checks were closed without (further) observation. */
export type LinkCloseReason =
  | 'TIME_LIMIT' | 'STEP_LIMIT' | 'REQUEST_LIMIT' | 'RATE_LIMITED' | 'CRAWL_DELAY_TOO_LONG' | 'NOT_COMPLETED';

export type ClaimedLinkCheck = {
  id: string;
  url: string;
  /** Observations already recorded (0 for a new target, 1 for a confirmation). */
  observations: number;
  previous: ObservationOutcome | null;
};

export type LinkCheckRecord = {
  observation: LinkObservation & { outcome: ObservationOutcome };
  state: 'awaiting_confirmation' | 'done';
  outcome: LinkCheckOutcome | null;
  errorCode: string | null;
};

export type LinkCheckStatus = { pending: number; awaiting: number; confirmInMs: number | null };

export interface LinkCheckStore {
  /** Inserts the run's eligible internal link targets (at most `limit`) once; returns the planned count. */
  planLinkChecks(runId: string, limit: number): Promise<number>;
  /** The check held under this key, else a due confirmation, else (if allowed) a new target. */
  claimLinkCheck(runId: string, leaseKey: string, allowNew: boolean): Promise<ClaimedLinkCheck | null>;
  /** Counts one HTTP request before it is sent; false when the run's request budget is spent. */
  beginLinkRequest(runId: string, checkId: string, leaseKey: string): Promise<boolean>;
  /** Records one observation once (a check no longer held under the key is left unchanged). */
  recordLinkCheck(runId: string, checkId: string, leaseKey: string, record: LinkCheckRecord): Promise<void>;
  linkCheckStatus(runId: string): Promise<LinkCheckStatus>;
  /** Ends every open check with the reason's outcome; returns how many were closed. */
  closeLinkChecks(runId: string, reason: LinkCloseReason): Promise<number>;
}
