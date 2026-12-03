import type { LinkCheckRecord, LinkObservation, ObservationOutcome } from './types.ts';

// Deterministic classification of link observations. Only 404/410 can become a broken link, and
// only after a second observation agrees; 401/403, 429, 5xx, timeouts and policy refusals never do.

const UNREACHABLE = new Set(['WEBSITE_TIMEOUT', 'WEBSITE_UNREACHABLE', 'DNS_RESOLUTION_FAILED', 'RESPONSE_READ_FAILED']);
const POLICY = new Set(['UNSAFE_DESTINATION', 'INVALID_WEBSITE_URL']);

export function classifyObservation(observation: LinkObservation): ObservationOutcome {
  switch (observation.refused) {
    case 'budget': return 'budget_skipped';
    case 'robots': return 'robots_blocked';
    case 'scope': return 'out_of_scope';
    case 'robots_unknown': return 'unchecked';
    default: break;
  }
  if (observation.error) {
    if (POLICY.has(observation.error)) return 'out_of_scope';
    return UNREACHABLE.has(observation.error) ? 'temporarily_unreachable' : 'inconclusive';
  }
  const status = observation.status;
  if (status === null) return 'inconclusive';
  if (status >= 200 && status < 300) return observation.hops > 0 ? 'redirected' : 'reachable';
  if (status === 404 || status === 410) return 'broken_candidate';
  if (status === 401 || status === 403) return 'access_restricted';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'temporarily_unreachable';
  return 'inconclusive';
}

/** Error code stored with the check: the request error, or why nothing was sent. */
export function observationCode(observation: LinkObservation): string | null {
  if (observation.error) return observation.error;
  if (observation.refused === 'budget') return 'REQUEST_LIMIT';
  if (observation.refused === 'robots_unknown') return 'ROBOTS_NOT_LOADED';
  return null;
}

/**
 * The check after this observation. A first broken candidate waits for confirmation; a second one
 * at the same destination confirms; a second one elsewhere (a redirect that changed) is inconclusive;
 * any other second answer decides the outcome. Both observations stay as evidence.
 */
export function resolveCheck(
  previous: { outcome: ObservationOutcome | null; finalUrl: string | null },
  observation: LinkObservation,
): LinkCheckRecord {
  const outcome = classifyObservation(observation);
  const stored = { ...observation, outcome };
  const errorCode = observationCode(observation);
  if (outcome === 'broken_candidate') {
    if (previous.outcome !== 'broken_candidate') return { observation: stored, state: 'awaiting_confirmation', outcome: null, errorCode };
    return previous.finalUrl === observation.final_url
      ? { observation: stored, state: 'done', outcome: 'confirmed_broken', errorCode }
      : { observation: stored, state: 'done', outcome: 'inconclusive', errorCode: 'DESTINATION_CHANGED' };
  }
  return { observation: stored, state: 'done', outcome, errorCode };
}
