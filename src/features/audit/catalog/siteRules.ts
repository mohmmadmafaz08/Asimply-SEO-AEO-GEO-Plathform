import type { RuleEntry } from './types';

// Rules evaluated across the pages of a site run (supabase/functions/_shared/crawl/site-rules/).

export const SITE_RULES: Record<string, RuleEntry> = {
  'metadata.title.duplicate': {
    name: 'Pages share the same title', level: 'observed',
    whyItMatters: 'When several pages have the same title, people and search engines cannot tell them apart in results or browser tabs.',
  },
  'metadata.description.duplicate': {
    name: 'Pages share the same meta description', level: 'observed',
    whyItMatters: 'Identical descriptions do not say how the pages differ, so search engines often replace them with an excerpt.',
  },
  'content.duplicate': {
    name: 'Pages have identical main content', level: 'observed',
    whyItMatters: 'Search engines usually show only one of several identical pages, and it may not be the one you prefer.',
  },
  'content.near_duplicate': {
    name: 'Pages may have very similar main content', level: 'advisory',
    whyItMatters: 'Very similar pages can compete with each other. Similarity is estimated, so check whether the pages really serve the same purpose.',
  },
  'links.internal.broken': {
    name: 'Internal link to a missing page', level: 'confirmed',
    whyItMatters: 'Visitors who follow the link reach an error page, and crawlers waste requests on an address that does not exist.',
    needsObservations: 2,
  },
  'links.internal.redirects_to_broken': {
    name: 'Internal link redirects to a missing page', level: 'confirmed',
    whyItMatters: 'The link is redirected and then ends at an error page, so visitors and crawlers never reach content.',
    needsObservations: 2,
  },
  'links.internal.redirected': {
    name: 'Internal link points to a redirect', level: 'observed',
    whyItMatters: 'The link still works, but every visit takes an extra request. Linking to the final address is faster.',
  },
  'links.internal.to_unavailable_page': {
    name: 'Internal links point to a page that answered with an error', level: 'observed',
    whyItMatters: 'The linked page answered with an error when it was crawled. This is one observation, not a confirmed broken link.',
  },
  'indexability.blocked_by_robots_but_linked': {
    name: 'Internal links point to a page blocked by robots.txt', level: 'observed',
    whyItMatters: 'Crawlers that respect robots.txt will not read the linked page. That can be intentional, for example for account or cart pages.',
  },
  'canonical.points_to_non_200': {
    name: 'Canonical link points to an unavailable page', level: 'confirmed',
    whyItMatters: 'A canonical link should name a page that loads. Search engines usually ignore one that points to an error.',
  },
  'international.hreflang_invalid': {
    name: 'Invalid hreflang declarations', level: 'observed',
    whyItMatters: 'Language alternates with an invalid language code or address cannot be used to show visitors the right language version.',
  },
  'international.hreflang_target_unavailable': {
    name: 'hreflang alternate points to an unavailable page', level: 'confirmed',
    whyItMatters: 'A language alternate that does not load cannot be offered to visitors of that language.',
  },
  'international.hreflang_missing_return_link': {
    name: 'hreflang alternate does not link back', level: 'observed',
    whyItMatters: 'Language alternates are usually only used when both pages name each other. A one-way declaration may be ignored.',
  },
  'links.orphan_in_sitemap': {
    name: 'Sitemap page with no internal links found', level: 'advisory',
    whyItMatters: 'A page that only the sitemap lists is hard for visitors to reach. Links on pages that were not crawled are not counted, so check before changing anything.',
  },
};
