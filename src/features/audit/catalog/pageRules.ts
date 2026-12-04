import type { RuleEntry } from './types';

// Rules evaluated on each page (supabase/functions/_shared/crawl/rules/ and the homepage rules in
// _shared/analysis/rules.ts). Evidence levels: see ./types.ts.

export const PAGE_RULES: Record<string, RuleEntry> = {
  'availability.not_found': {
    name: 'Page not found or removed', level: 'confirmed',
    whyItMatters: 'A 404 or 410 answer tells browsers and crawlers that the page does not exist, so its content cannot be shown or indexed.',
  },
  'availability.access_restricted': {
    name: 'Access to the page is restricted', level: 'observed',
    whyItMatters: 'A 401 or 403 answer keeps crawlers and visitors without access out. That is right for private pages and a problem for public ones.',
  },
  'availability.rate_limited': {
    name: 'Crawler was rate limited', level: 'observed',
    whyItMatters: 'A 429 answer asked the crawler to slow down, so the page was not assessed. It does not show that visitors are affected.',
  },
  'availability.server_error': {
    name: 'Server error', level: 'confirmed',
    whyItMatters: 'A 5xx answer means the server failed to produce the page. Visitors and crawlers see an error instead of the content.',
  },
  'availability.http_error': {
    name: 'Page returns an error status', level: 'confirmed',
    whyItMatters: 'Browsers and search engine crawlers treat 4xx and 5xx responses as errors, so the page content may not be shown or indexed.',
  },
  'availability.fetch_failed': {
    name: 'Page could not be fetched', level: 'confirmed',
    whyItMatters: 'Nothing about a page that could not be fetched can be assessed. When our own request also failed, visitors may be affected too.',
  },
  'availability.redirect_chain': {
    name: 'Long redirect chain', level: 'observed',
    whyItMatters: 'Every redirect is an extra request before the page loads, and crawlers may stop following long chains.',
  },
  'availability.redirect_loop': {
    name: 'Redirect loop', level: 'observed',
    whyItMatters: 'A redirect that leads back to an address already visited never reaches a page, so the content cannot be loaded.',
  },
  'metadata.title.missing': {
    name: 'Missing page title', level: 'observed',
    whyItMatters: 'The title appears in browser tabs and is usually the headline of a search result. Without one, search engines have to generate a label from the page.',
  },
  'metadata.title.long': {
    name: 'Long page title', level: 'advisory',
    whyItMatters: 'Search results show a limited width of the title. Words beyond that are cut off, so the end of a long title may not be seen.',
  },
  'metadata.title.short': {
    name: 'Very short page title', level: 'advisory',
    whyItMatters: 'A very short title may not tell people or search engines what the page is about.',
  },
  'metadata.description.missing': {
    name: 'Missing meta description', level: 'observed',
    whyItMatters: 'Search engines may use the meta description as the text under the result. Without one they choose an excerpt from the page, which may not describe it well.',
  },
  'metadata.description.long': {
    name: 'Long meta description', level: 'advisory',
    whyItMatters: 'Search results show a limited length of the description, so a long one is often shortened.',
  },
  'metadata.description.short': {
    name: 'Short meta description', level: 'advisory',
    whyItMatters: 'A very short description gives little information about what visitors will find on the page.',
  },
  'headings.h1.missing': {
    name: 'No H1 heading', level: 'observed',
    whyItMatters: 'The H1 is the main heading of the page. It helps visitors, screen reader users and search engines understand the topic.',
  },
  'headings.h1.multiple': {
    name: 'Multiple H1 headings', level: 'observed',
    whyItMatters: 'Several top-level headings make it less clear which topic the page is mainly about.',
  },
  'headings.level_skipped': {
    name: 'Skipped heading level', level: 'observed',
    whyItMatters: 'Screen reader users often navigate by headings. Skipping a level makes the outline harder to follow.',
  },
  'canonical.missing': {
    name: 'No canonical URL declared', level: 'observed',
    whyItMatters: 'A canonical link names the preferred address of a page. Without one, search engines choose between duplicate addresses themselves.',
  },
  'canonical.multiple': {
    name: 'Several different canonical URLs', level: 'observed',
    whyItMatters: 'Conflicting canonical declarations are usually ignored, so the preferred address stays unclear.',
  },
  'canonical.invalid': {
    name: 'Invalid canonical URL', level: 'observed',
    whyItMatters: 'A canonical link that is not a valid absolute address cannot be followed and is usually ignored.',
  },
  'canonical.points_elsewhere': {
    name: 'Canonical URL points to another page', level: 'observed',
    whyItMatters: 'This asks search engines to treat another address as the main version, so this page itself is usually not indexed. That is right for duplicates and a problem otherwise.',
  },
  'structured_data.parse_error': {
    name: 'Structured data cannot be parsed', level: 'observed',
    whyItMatters: 'Structured data that is not valid JSON cannot be read by search engines or other tools, so none of it is used.',
  },
  'content.thin': {
    name: 'Little text content', level: 'advisory',
    whyItMatters: 'Pages with very little text give visitors and search engines little information about what you offer.',
  },
  'indexability.noindex_in_sitemap': {
    name: 'Sitemap lists a page marked noindex', level: 'observed',
    whyItMatters: 'A sitemap lists pages you want found, while noindex asks search engines to leave the page out. The two signals contradict each other.',
  },
  'links.internal.none': {
    name: 'No internal links', level: 'observed',
    whyItMatters: 'Links to your other pages help visitors continue to them and help crawlers discover them.',
  },
};
