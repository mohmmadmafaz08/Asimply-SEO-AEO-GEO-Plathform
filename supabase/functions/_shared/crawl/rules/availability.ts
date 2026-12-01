import { SOURCE_LIMITS } from '../source.ts';
import { headSource, signal } from './signals.ts';
import type { PageRule, RuleResult } from './types.ts';

// Availability rules. They need no HTML, so they also apply to error pages and to pages that could
// not be fetched at all. Redirect rules use our own request (the rendering service follows
// redirects without reporting them).

const MAX_REDIRECT_HOPS = 2;

const FAILURE_CAUSES: Record<string, string> = {
  FIRECRAWL_SCRAPE_FAILED: 'The page rendering service could not return this page.',
  REDIRECTED_OFF_SITE: 'The page redirected to another website, which is outside the crawl scope.',
  UNSAFE_DESTINATION: 'The address resolved to a network address the crawler does not connect to.',
  DNS_RESOLUTION_FAILED: 'The website address could not be resolved.',
  WEBSITE_TIMEOUT: 'The website did not answer in time.',
};

export const availabilityRules: PageRule[] = [
  {
    id: 'availability.http_error', version: 1, category: 'availability', severity: 'critical',
    title: 'Page returned an HTTP error',
    recommendation: 'Make the page return HTTP 200, or redirect it permanently to the page that replaces it.',
    evaluate: (record) => record.fetch_status === 'fetched' && record.http_status !== null && record.http_status >= 400
      ? {
        description: `The page answered with HTTP ${record.http_status} when it was crawled, so visitors and search engines may not see its content.`,
        evidence: { http_status: record.http_status },
      }
      : null,
  },
  {
    id: 'availability.fetch_failed', version: 1, category: 'availability', severity: 'high',
    title: 'Page could not be fetched',
    recommendation: 'Check that the page loads for visitors. If it does, the problem may have been temporary: run the analysis again later.',
    evaluate: (record) => {
      if (record.fetch_status !== 'failed') return null;
      const code = record.fetch_error_code ?? 'UNKNOWN';
      const cause = FAILURE_CAUSES[code] ?? 'The cause may be on the website or with the crawling service.';
      return {
        description: `This page could not be fetched and analysed during this crawl (${code}). ${cause} Nothing else about the page was assessed.`,
        evidence: { error_code: code },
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
