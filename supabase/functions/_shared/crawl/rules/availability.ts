import { SOURCE_LIMITS } from '../source.ts';
import { httpStatusRules } from './http-status.ts';
import { headSource, signal } from './signals.ts';
import type { Attribution, PageRule, RuleResult } from './types.ts';

// Availability rules. They need no HTML, so they also apply to error pages and to pages that could
// not be fetched at all. Redirect rules use our own request (the rendering service follows
// redirects without reporting them), so they describe the website.

const MAX_REDIRECT_HOPS = 2;

const FAILURE_CAUSES: Record<string, string> = {
  FIRECRAWL_SCRAPE_FAILED: 'The page rendering service could not return this page.',
  REDIRECTED_OFF_SITE: 'The page redirected to another website, which is outside the crawl scope.',
  UNSAFE_DESTINATION: 'The address resolved to a network address the crawler does not connect to.',
  DNS_RESOLUTION_FAILED: 'The website address could not be resolved.',
  WEBSITE_TIMEOUT: 'The website did not answer in time.',
};

const ATTRIBUTION_NOTES: Record<Attribution, string> = {
  website: 'Our own request to the website also failed.',
  provider: 'The failure came from the page rendering service; it is not necessarily a problem with the website.',
  crawler_policy: 'The crawler\'s safety rules stopped the request; this is not necessarily a problem for visitors.',
  unknown: 'The cause could not be determined; it is not necessarily a problem with the website.',
};

const attributionOf = (value: string | null | undefined): Attribution =>
  value === 'website' || value === 'provider' || value === 'crawler_policy' ? value : 'unknown';

export const availabilityRules: PageRule[] = [
  ...httpStatusRules,
  {
    id: 'availability.fetch_failed', version: 2, category: 'availability', severity: 'high',
    title: 'Page could not be fetched',
    recommendation: 'Check that the page loads for visitors. If it does, the problem may have been temporary: run the analysis again later.',
    evaluate: (record) => {
      if (record.fetch_status !== 'failed') return null;
      const code = record.fetch_error_code ?? 'UNKNOWN';
      const attribution = attributionOf(record.failure_attribution);
      const cause = FAILURE_CAUSES[code] ?? '';
      return {
        description: `This page could not be fetched and analysed during this crawl (${code}). ${cause} ${ATTRIBUTION_NOTES[attribution]} Nothing else about the page was assessed.`
          .replace(/ {2,}/g, ' '),
        evidence: { error_code: code, attribution },
        attribution,
      };
    },
  },
  {
    id: 'availability.redirect_chain', version: 1, category: 'availability', severity: 'medium',
    title: 'Long redirect chain',
    recommendation: 'Link directly to the final URL, and redirect old URLs to their destination in a single step.',
    evaluate: (record): RuleResult | null => {
      const source = headSource(record);
      if (source.status === 'unavailable' && source.reason === 'TOO_MANY_REDIRECTS') {
        const atLeast = SOURCE_LIMITS.maxRedirects + 1;
        return {
          description: `Our own request to this URL was redirected more than ${SOURCE_LIMITS.maxRedirects} times and stopped before reaching a page.`,
          evidence: { hops_at_least: atLeast, observed_in: 'source', error_code: 'TOO_MANY_REDIRECTS' },
        };
      }
      const chain = record.redirect_chain;
      if (signal(record, 'redirects') !== 'collected' || !chain || chain.length <= MAX_REDIRECT_HOPS) return null;
      return {
        description: `Our own request to this URL passed through ${chain.length} redirects before reaching the final page. Each extra hop slows down visitors and crawlers.`,
        evidence: { hops: chain.length, chain: chain.map((hop) => ({ url: hop.url, status: hop.status })), observed_in: 'source' },
      };
    },
  },
  {
    id: 'availability.redirect_loop', version: 1, category: 'availability', severity: 'high',
    title: 'Redirect loop',
    recommendation: 'Fix the redirect rules so this URL ends at a page that answers HTTP 200.',
    evaluate: (record) => {
      const source = headSource(record);
      return source.status === 'unavailable' && source.reason === 'REDIRECT_LOOP'
        ? {
          description: 'Our own request to this URL was redirected back to a URL it had already visited, so it never reached a page. Browsers with stored cookies may behave differently.',
          evidence: { observed_in: 'source', error_code: 'REDIRECT_LOOP' },
        }
        : null;
    },
  },
];
