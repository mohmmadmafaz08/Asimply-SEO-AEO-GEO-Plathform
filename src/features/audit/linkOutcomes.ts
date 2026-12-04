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

/** explanation: no request was attempted; afterRequest: at least one was (the refusal came at a redirect hop or at connect). */
type OutcomeCopy = { label: string; group: LinkOutcomeGroup; explanation: string; afterRequest?: string };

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
    explanation: 'robots.txt disallows the target, so it was not requested.',
    afterRequest: 'The target was requested and redirects to an address robots.txt disallows; that address was not requested.' },
  out_of_scope: { label: 'Not checked: out of scope', group: 'not_checked',
    explanation: 'The target is outside the verified site or is not a valid web address, so it was not requested.',
    afterRequest: 'A request was attempted, but the target or a redirect from it leaves the verified site or was refused by the crawler\'s safety rules, so no conclusion was drawn.' },
  budget_skipped: { label: 'Not checked: check limit reached', group: 'not_checked',
    explanation: 'The run reached its limit of link-check requests before this target was requested.',
    afterRequest: 'The run reached its limit of link-check requests before this target\'s check could finish.' },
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

/** The explanation for a target, depending on whether any request was attempted for it. */
export function linkExplanation(value: string | null, requests: number): string {
  const copy = linkOutcome(value);
  return requests > 0 && copy.afterRequest ? copy.afterRequest : copy.explanation;
}

/** The stored outcomes of a group (the server filter is per outcome; a group is shown as one choice). */
export function outcomesOf(groups: LinkOutcomeGroup[]): LinkOutcome[] {
  return LINK_OUTCOMES.filter((outcome) => groups.includes(OUTCOMES[outcome].group));
}

export type LinkListFilters = { query: string; groups: LinkOutcomeGroup[]; sort: 'url' | 'outcome' };
export const EMPTY_LINK_FILTERS: LinkListFilters = { query: '', groups: [], sort: 'url' };

const isGroup = (value: string): value is LinkOutcomeGroup => (LINK_OUTCOME_GROUPS as readonly string[]).includes(value);

/** Links filters and the open target from the URL (prefixed "l", except target=<check id>). Malformed values are dropped. */
export function parseLinkSearch(params: URLSearchParams): { targetId: number | null; links: LinkListFilters } {
  const target = params.get('target');
  const id = target && /^[1-9][0-9]{0,15}$/.test(target) ? Number(target) : null;
  return {
    targetId: id !== null && Number.isSafeInteger(id) ? id : null,
    links: {
      query: (params.get('lq') ?? '').slice(0, 200),
      groups: [...new Set((params.get('outcome') ?? '').split(',').filter(isGroup))],
      sort: params.get('lsort') === 'outcome' ? 'outcome' : 'url',
    },
  };
}

export function writeLinkSearch(params: URLSearchParams, targetId: number | null | undefined, links: LinkListFilters | undefined): void {
  if (targetId) params.set('target', String(targetId));
  if (!links) return;
  if (links.query.trim()) params.set('lq', links.query);
  if (links.groups.length) params.set('outcome', links.groups.join(','));
  if (links.sort !== 'url') params.set('lsort', links.sort);
}

/** Counts per group from the server's exact per-outcome counts (never from a partial list). */
export function groupOutcomeCounts(byOutcome: Record<string, number>): Record<LinkOutcomeGroup, number> {
  const result = Object.fromEntries(LINK_OUTCOME_GROUPS.map((group) => [group, 0])) as Record<LinkOutcomeGroup, number>;
  for (const [outcome, count] of Object.entries(byOutcome)) result[linkOutcome(outcome).group] += count;
  return result;
}
