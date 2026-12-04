/**
 * Internal link-check outcomes (analysis_url_checks.outcome; 'open' when a check has not finished).
 * A link is called broken only after two matching 404/410 observations at least 30 seconds apart.
 * Restricted access, rate limits, server errors, timeouts and refusals are never called broken.
 */
export const LINK_OUTCOMES = [
  'confirmed_broken', 'redirected', 'access_restricted', 'rate_limited', 'temporarily_unreachable', 'robots_blocked',
  'out_of_scope', 'budget_skipped', 'unchecked', 'open', 'inconclusive', 'reachable',
] as const;
export type LinkOutcome = (typeof LINK_OUTCOMES)[number];

export const LINK_OUTCOME_GROUPS = [
  'confirmed_broken', 'redirected', 'access_restricted', 'rate_limited', 'temporarily_unreachable', 'robots_blocked', 'not_checked',
  'inconclusive', 'reachable',
] as const;
export type LinkOutcomeGroup = (typeof LINK_OUTCOME_GROUPS)[number];

type OutcomeCopy = { label: string; group: LinkOutcomeGroup; explanation: string };

const OUTCOMES: Record<LinkOutcome, OutcomeCopy> = {
  confirmed_broken: { label: 'Confirmed broken', group: 'confirmed_broken',
    explanation: 'The target answered 404 or 410 on two checks at least 30 seconds apart.' },
  redirected: { label: 'Redirected', group: 'redirected', explanation: 'The target redirects and the final page loads.' },
  access_restricted: { label: 'Access restricted', group: 'access_restricted',
    explanation: 'The target answered 401 or 403. It may be private on purpose; this is not a broken link.' },
  rate_limited: { label: 'Rate limited', group: 'rate_limited',
    explanation: 'The website asked the checker to slow down (429), so the target was not assessed.' },
  temporarily_unreachable: { label: 'Temporarily unreachable', group: 'temporarily_unreachable',
    explanation: 'A server error, timeout or refused connection. It may be temporary; this is not a broken link.' },
  robots_blocked: { label: 'Blocked by robots.txt', group: 'robots_blocked',
    explanation: 'robots.txt disallows the target, so it was not requested.' },
  out_of_scope: { label: 'Not checked: out of scope', group: 'not_checked',
    explanation: 'The target, or a redirect from it, leaves the verified site, or the crawler\'s safety rules did not allow the request.' },
  budget_skipped: { label: 'Not checked: check limit reached', group: 'not_checked',
    explanation: 'The run reached its limit of link checks before this target.' },
  unchecked: { label: 'Not checked', group: 'not_checked',
    explanation: 'The target was not requested in this run, for example because robots.txt could not be read.' },
  open: { label: 'Not checked: unfinished', group: 'not_checked', explanation: 'The check had not finished when this result was read.' },
  inconclusive: { label: 'Inconclusive', group: 'inconclusive',
    explanation: 'The answer was unexpected, or a second check reached a different destination, so no conclusion was drawn.' },
  reachable: { label: 'Reachable', group: 'reachable', explanation: 'The target answered with a 2xx status.' },
};

export const LINK_GROUP_LABELS: Record<LinkOutcomeGroup, string> = {
  confirmed_broken: 'Confirmed broken', redirected: 'Redirected', access_restricted: 'Access restricted', rate_limited: 'Rate limited',
  temporarily_unreachable: 'Temporarily unreachable', robots_blocked: 'Blocked by robots.txt', not_checked: 'Not checked',
  inconclusive: 'Inconclusive', reachable: 'Reachable',
};

const isOutcome = (value: string): value is LinkOutcome => (LINK_OUTCOMES as readonly string[]).includes(value);

/** Copy for an outcome; an unknown value from a newer server is shown as inconclusive, never as broken or reachable. */
export function linkOutcome(value: string | null): OutcomeCopy {
  if (value === null) return OUTCOMES.open;
  return isOutcome(value) ? OUTCOMES[value] : { ...OUTCOMES.inconclusive, label: 'Unrecognised outcome' };
}

/** Counts per group from the server's exact per-outcome counts (never from a partial list). */
export function groupOutcomeCounts(byOutcome: Record<string, number>): Record<LinkOutcomeGroup, number> {
  const result = Object.fromEntries(LINK_OUTCOME_GROUPS.map((group) => [group, 0])) as Record<LinkOutcomeGroup, number>;
  for (const [outcome, count] of Object.entries(byOutcome)) result[linkOutcome(outcome).group] += count;
  return result;
}
