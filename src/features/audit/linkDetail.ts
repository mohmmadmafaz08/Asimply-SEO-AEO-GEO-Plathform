import type { LinkOutcomeGroup } from './linkOutcomes';

// Plain-language copy for the target panel. Codes are those of supabase/functions/_shared/crawl/links/classify.ts.

const ERROR_CODES: Record<string, string> = {
  WEBSITE_TIMEOUT: 'The request timed out.',
  WEBSITE_UNREACHABLE: 'The connection to the website failed.',
  DNS_RESOLUTION_FAILED: 'The website’s address could not be resolved.',
  RESPONSE_READ_FAILED: 'The answer could not be read completely.',
  UNSAFE_DESTINATION: 'The crawler’s safety rules did not allow this address (for example a private network address).',
  INVALID_WEBSITE_URL: 'The address is not a valid web address.',
  REQUEST_LIMIT: 'The run reached its limit of link checks before this target.',
  ROBOTS_NOT_LOADED: 'robots.txt could not be read, so the target was not requested.',
  DESTINATION_CHANGED: 'The two checks ended at different destinations, so no conclusion was drawn.',
};

/** The stored error code explained, or null when there is none. Unknown codes are shown as stored. */
export function linkErrorText(code: string | null): string | null {
  if (!code) return null;
  return ERROR_CODES[code] ?? `Error code ${code}.`;
}

/** Website findings produced from link checks of each kind (site-rules/links.ts), for "findings of this kind". */
export const RULES_BY_GROUP: Partial<Record<LinkOutcomeGroup, string[]>> = {
  confirmed_broken: ['links.internal.broken', 'links.internal.redirects_to_broken'],
  redirected: ['links.internal.redirected'],
  robots_blocked: ['indexability.blocked_by_robots_but_linked'],
  access_restricted: ['links.internal.to_unavailable_page'],
  temporarily_unreachable: ['links.internal.to_unavailable_page'],
};
