import type { PageSnapshot } from './snapshot.ts';

export type FindingCategory = 'availability' | 'metadata' | 'headings' | 'links' | 'content';
export type FindingSeverity = 'critical' | 'high' | 'medium' | 'low';

export type Finding = {
  rule_id: string;
  rule_version: number;
  category: FindingCategory;
  severity: FindingSeverity;
  title: string;
  description: string;
  recommendation: string;
  evidence: Record<string, string | number | boolean | null>;
};

type Rule = (page: PageSnapshot) => Finding | null;

export const TITLE_MAX = 60;
export const TITLE_MIN = 10;
export const DESCRIPTION_MAX = 160;
const DESCRIPTION_MIN = 50;
const THIN_CONTENT_WORDS = 150;

function finding(
  rule_id: string,
  category: FindingCategory,
  severity: FindingSeverity,
  title: string,
  description: string,
  recommendation: string,
  evidence: Finding['evidence'] = {},
): Finding {
  return { rule_id, rule_version: 1, category, severity, title, description, recommendation, evidence };
}

const RULES: Rule[] = [
  (page) => page.http_status !== null && page.http_status >= 400
    ? finding('availability.http_error', 'availability', 'critical', `Page returned HTTP ${page.http_status}`,
      'The page responded with an error status, so visitors and crawlers may not see its content.',
      'Make the page return HTTP 200, or redirect it to a working page.',
      { http_status: page.http_status })
    : null,
  (page) => !page.title
    ? finding('metadata.title.missing', 'metadata', 'high', 'Page title is missing',
      'No <title> was found. Search results and browser tabs use the title to describe the page.',
      'Add a unique, descriptive title for this page.')
    : null,
  (page) => page.title && page.title.length > TITLE_MAX
    ? finding('metadata.title.long', 'metadata', 'low', 'Page title is long',
      `The title has ${page.title.length} characters. Search engines often shorten titles longer than about ${TITLE_MAX} characters.`,
      'Put the most important words first and keep the title concise.',
      { length: page.title.length, title: page.title })
    : null,
  (page) => page.title && page.title.length < TITLE_MIN
    ? finding('metadata.title.short', 'metadata', 'low', 'Page title is very short',
      `The title has only ${page.title.length} characters and may not describe the page well.`,
      'Describe what the page offers, for example the main product or service and your brand.',
      { length: page.title.length, title: page.title })
    : null,
  (page) => !page.meta_description
    ? finding('metadata.description.missing', 'metadata', 'medium', 'Meta description is missing',
      'No meta description was found. Search engines may then pick a snippet from the page text.',
      'Add a meta description that summarises the page in one or two sentences.')
    : null,
  (page) => page.meta_description && page.meta_description.length > DESCRIPTION_MAX
    ? finding('metadata.description.long', 'metadata', 'low', 'Meta description is long',
      `The meta description has ${page.meta_description.length} characters. Longer descriptions are often shortened in search results.`,
      `Keep the meta description under about ${DESCRIPTION_MAX} characters.`,
      { length: page.meta_description.length })
    : null,
  (page) => page.meta_description && page.meta_description.length < DESCRIPTION_MIN
    ? finding('metadata.description.short', 'metadata', 'low', 'Meta description is short',
      `The meta description has only ${page.meta_description.length} characters.`,
      'Expand the description so it explains what visitors will find on the page.',
      { length: page.meta_description.length })
    : null,
  (page) => !page.headings.some((heading) => heading.level === 1)
    ? finding('headings.h1.missing', 'headings', 'medium', 'No H1 heading found',
      'The page has no top-level heading in its main content.',
      'Add one H1 heading that states the main topic of the page.')
    : null,
  (page) => {
    const count = page.headings.filter((heading) => heading.level === 1).length;
    return count > 1
      ? finding('headings.h1.multiple', 'headings', 'low', 'More than one H1 heading',
        `The page has ${count} H1 headings, which makes its main topic less clear.`,
        'Keep one H1 for the main topic and use H2 and H3 for sections.',
        { h1_count: count })
      : null;
  },
  (page) => {
    for (let index = 1; index < page.headings.length; index += 1) {
      const previous = page.headings[index - 1].level;
      const current = page.headings[index].level;
      if (current > previous + 1) {
        return finding('headings.level_skipped', 'headings', 'low', 'Heading levels are skipped',
          `An H${previous} is followed by an H${current}, which skips a level in the page outline.`,
          'Use heading levels in order (H1, then H2, then H3) so the structure is easy to follow.',
          { from_level: previous, to_level: current, heading: page.headings[index].text });
      }
    }
    return null;
  },
  (page) => page.internal_link_count === 0
    ? finding('links.internal.none', 'links', 'medium', 'No internal links found',
      'The main content does not link to other pages on this website.',
      'Link to your key pages, such as services, products or contact, from the homepage.')
    : null,
  (page) => page.word_count < THIN_CONTENT_WORDS
    ? finding('content.thin', 'content', 'low', 'Little text content',
      `The main content has about ${page.word_count} words.`,
      'Explain what you offer, who it is for and how to get started in plain text on the page.',
      { word_count: page.word_count })
    : null,
];

/** Deterministic checks for one page. The same snapshot always gives the same findings. */
export function evaluatePage(page: PageSnapshot): Finding[] {
  return RULES.map((rule) => rule(page)).filter((result): result is Finding => result !== null);
}
