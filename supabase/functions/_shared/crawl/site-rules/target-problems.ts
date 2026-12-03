import type { RuleSeverity } from '../rules/types.ts';
import type { SiteCheck, SitePage } from './types.ts';

// What this run observed about a destination (a crawled page or a link-checked URL), with the specific
// reason kept: missing, restricted, a temporary server error, a redirect loop or another HTTP error.
// Only our own requests count: a crawled page's problem is the website-attributed availability finding
// (one observation); a link check is confirmed_broken (two observations) or one observed status.

export type ProblemKind = 'missing' | 'restricted' | 'server_error' | 'redirect_loop' | 'http_error';

export type TargetProblem = { kind: ProblemKind; httpStatus: number | null; observations: 1 | 2 };

const PAGE_RULE_PROBLEM: Record<string, ProblemKind> = {
  'availability.not_found': 'missing',
  'availability.access_restricted': 'restricted',
  'availability.server_error': 'server_error',
  'availability.fetch_failed': 'server_error',
  'availability.redirect_loop': 'redirect_loop',
  'availability.http_error': 'http_error',
};

export function pageProblem(page: SitePage): TargetProblem | null {
  const kind = page.unavailable ? PAGE_RULE_PROBLEM[page.unavailable] : undefined;
  return kind ? { kind, httpStatus: page.http_status, observations: 1 } : null;
}

export function checkProblem(check: SiteCheck): TargetProblem | null {
  if (check.outcome === 'confirmed_broken') return { kind: 'missing', httpStatus: check.http_status, observations: 2 };
  if (check.outcome === 'access_restricted') return { kind: 'restricted', httpStatus: check.http_status, observations: 1 };
  if (check.outcome === 'temporarily_unreachable' && check.http_status !== null && check.http_status >= 500) {
    return { kind: 'server_error', httpStatus: check.http_status, observations: 1 };
  }
  return null;
}

/** Coverage reason for a link check that observed nothing conclusive about availability. */
export function inconclusiveReason(check: SiteCheck): string {
  switch (check.outcome) {
    case 'temporarily_unreachable': return 'inconclusive_timeout_or_network';
    case 'rate_limited': return 'inconclusive_rate_limited';
    case 'unchecked': case 'budget_skipped': case null: return 'inconclusive_unchecked';
    default: return `inconclusive_${check.outcome}`;
  }
}

/** Plain-language statement of what was observed; a single observation is never called confirmed. */
export function describeProblem(problem: TargetProblem): string {
  const status = problem.httpStatus ? `HTTP ${problem.httpStatus}` : 'an error';
  const when = problem.observations === 2 ? 'on two checks at least 30 seconds apart' : 'when this crawl requested it (one observation)';
  switch (problem.kind) {
    case 'missing': return `it answered ${status} (not found) ${when}`;
    case 'restricted': return `it answered ${status} (access restricted) ${when}; this can be intentional`;
    case 'server_error': return `it answered ${status} (server error) ${when}; this may be temporary`;
    case 'redirect_loop': return `it redirects in a loop ${when}`;
    default: return `it answered ${status} ${when}`;
  }
}

export type ProblemPolicy = Record<ProblemKind, { severity: RuleSeverity; recommendation: string }>;

export function problemEvidence(problem: TargetProblem) {
  return { target_problem: problem.kind, http_status: problem.httpStatus, observations: problem.observations,
    confirmed_twice: problem.observations === 2 };
}
