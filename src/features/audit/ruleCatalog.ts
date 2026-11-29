/**
 * Plain-language context for each deterministic audit rule (supabase/functions/_shared/
 * analysis/rules.ts). The finding itself stores what was observed and the recommended
 * fix; this explains why the check exists. A test keeps both lists in sync.
 */
export const RULE_CATALOG: Record<string, { name: string; whyItMatters: string }> = {
  'availability.http_error': {
    name: 'Page returns an error status',
    whyItMatters:
      'Browsers and search engine crawlers treat 4xx and 5xx responses as errors, so the page content may not be shown or indexed.',
  },
  'metadata.title.missing': {
    name: 'Missing page title',
    whyItMatters:
      'The title appears in browser tabs and is usually the headline of a search result. Without one, search engines have to generate a label from the page.',
  },
  'metadata.title.long': {
    name: 'Long page title',
    whyItMatters:
      'Search results show a limited width of the title. Words beyond that are cut off, so the end of a long title may not be seen.',
  },
  'metadata.title.short': {
    name: 'Very short page title',
    whyItMatters: 'A very short title may not tell people or search engines what the page is about.',
  },
  'metadata.description.missing': {
    name: 'Missing meta description',
    whyItMatters:
      'Search engines may use the meta description as the text under the result. Without one they choose an excerpt from the page, which may not describe it well.',
  },
  'metadata.description.long': {
    name: 'Long meta description',
    whyItMatters: 'Search results show a limited length of the description, so a long one is often shortened.',
  },
  'metadata.description.short': {
    name: 'Short meta description',
    whyItMatters: 'A very short description gives little information about what visitors will find on the page.',
  },
  'headings.h1.missing': {
    name: 'No H1 heading',
    whyItMatters:
      'The H1 is the main heading of the page. It helps visitors, screen reader users and search engines understand the topic.',
  },
  'headings.h1.multiple': {
    name: 'Multiple H1 headings',
    whyItMatters: 'Several top-level headings make it less clear which topic the page is mainly about.',
  },
  'headings.level_skipped': {
    name: 'Skipped heading level',
    whyItMatters:
      'Screen reader users often navigate by headings. Skipping a level makes the outline harder to follow.',
  },
  'links.internal.none': {
    name: 'No internal links',
    whyItMatters:
      'Links to your other pages help visitors continue to them and help crawlers discover them.',
  },
  'content.thin': {
    name: 'Little text content',
    whyItMatters:
      'Pages with very little text give visitors and search engines little information about what you offer.',
  },
};

export function ruleName(ruleId: string): string | null {
  return RULE_CATALOG[ruleId]?.name ?? null;
}

export function whyItMatters(ruleId: string): string | null {
  return RULE_CATALOG[ruleId]?.whyItMatters ?? null;
}
