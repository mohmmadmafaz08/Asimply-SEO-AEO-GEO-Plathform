import type { Attribution, Json, PageRule, PageRuleRecord, RuleResult, RuleSeverity } from './types.ts';

// HTTP error responses of fetched pages, classified by status. The status comes from the page
// rendering service; our own request to the same URL confirms it (website), contradicts it
// (provider: e.g. the service was blocked), or did not check it (unknown). Unconfirmed responses
// are reported as analysis limitations, never as confirmed website problems.

type StatusClass = {
  id: string;
  matches: (status: number) => boolean;
  severity: RuleSeverity;
  title: string;
  recommendation: string;
  explain: (status: number) => string;
};

const CLASSES: StatusClass[] = [
  {
    id: 'availability.not_found', matches: (s) => s === 404 || s === 410, severity: 'high',
    title: 'Page not found or removed',
    recommendation: 'If the page was removed on purpose, update or remove the links and sitemap entries that point to it, or redirect it permanently to a closely related page. If it should exist, restore it.',
    explain: (s) => s === 410
      ? 'The page answered HTTP 410 (gone): it reports that it was removed on purpose.'
      : 'The page answered HTTP 404 (not found): it does not exist at this URL, or was removed.',
  },
  {
    id: 'availability.access_restricted', matches: (s) => s === 401 || s === 403, severity: 'medium',
    title: 'Access to the page is restricted',
    recommendation: 'If the page is meant to be public, allow access for visitors and crawlers. If it is private on purpose, keep it out of the sitemap and public navigation.',
    explain: (s) => `The page answered HTTP ${s} (${s === 401 ? 'authentication required' : 'forbidden'}). This can be intentional, for example for a login or members-only area.`,
  },
  {
    id: 'availability.rate_limited', matches: (s) => s === 429, severity: 'low',
    title: 'Crawler was rate limited',
    recommendation: 'If you want this page analysed, allow a slower request rate for crawlers, or run the analysis again later.',
    explain: () => 'The website answered HTTP 429 (too many requests), so this page could not be assessed during this crawl. This is an analysis limitation, not necessarily a problem for visitors.',
  },
  {
    id: 'availability.server_error', matches: (s) => s >= 500 && s <= 599, severity: 'high',
    title: 'Server error',
    recommendation: 'Check the server logs for this URL and fix the cause of the error. If the error was temporary, run the analysis again to confirm.',
    explain: (s) => `The page answered HTTP ${s} (server error) when it was crawled, so visitors and search engines may not see its content.`,
  },
  {
    id: 'availability.http_error', matches: (s) => s >= 400 && s <= 499 && ![401, 403, 404, 410, 429].includes(s), severity: 'medium',
    title: 'Page returned an HTTP error',
    recommendation: 'Check how the server handles this URL. If the page should be reachable, fix the response; otherwise remove links to it.',
    explain: (s) => `The page answered HTTP ${s}, so visitors and search engines may not see its content.`,
  },
];

function ownStatus(record: PageRuleRecord): number | null {
  const source = record.head_source;
  return source?.status === 'collected' && typeof source.http_status === 'number' ? source.http_status : null;
}

function confirmation(status: number, own: number | null): { attribution: Attribution; note: string } {
  if (own === null) {
    return { attribution: 'unknown', note: ' Our own request did not check this page, so the response is not confirmed.' };
  }
  if (own >= 400) return { attribution: 'website', note: '' };
  return {
    attribution: 'provider',
    note: ` Our own request received HTTP ${own}, so HTTP ${status} may have been specific to the page rendering service.`,
  };
}

function evaluate(statusClass: StatusClass, record: PageRuleRecord): RuleResult | null {
  const status = record.http_status;
  if (record.fetch_status !== 'fetched' || status === null || !statusClass.matches(status)) return null;
  const own = ownStatus(record);
  const { attribution, note } = confirmation(status, own);
  const evidence: { [key: string]: Json } = {
    http_status: status, observed_by: 'rendering_service', own_request_status: own,
    confirmed_by_own_request: own !== null && own >= 400,
  };
  return { description: `${statusClass.explain(status)}${note}`, evidence, attribution };
}

export const httpStatusRules: PageRule[] = CLASSES.map((statusClass) => ({
  id: statusClass.id, version: statusClass.id === 'availability.http_error' ? 2 : 1, category: 'availability',
  severity: statusClass.severity, title: statusClass.title, recommendation: statusClass.recommendation,
  evaluate: (record) => evaluate(statusClass, record),
}));
