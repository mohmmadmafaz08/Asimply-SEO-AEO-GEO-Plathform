// Content keyword candidates (content-v2) from the stored page signals of the latest audit run: titles, meta
// descriptions and headings. Page bodies are not stored, so candidates say what pages are titled and headed with,
// not what their text covers. They are inferences from the site's own wording, never search demand.
import type { AuditPage, BusinessContext } from './inputs.ts';
import { normalizeText, stem, STOPWORDS, stemSet } from './text.ts';

export const EXTRACTOR_VERSION = 'content-v2';
export const MAX_CANDIDATES = 300;

export type CandidateField = 'title' | 'description' | 'h1' | 'subheading';
export type Candidate = {
  phrase: string;
  page_count: number;
  occurrences: Record<CandidateField, number>;
  page_ids: string[];
  business_terms: string[];
  relevance: 'business_match' | 'repeated_theme' | 'single_page';
};

const SKIPPED_LANDMARKS = new Set(['nav', 'footer', 'header', 'aside']);
const TITLE_SEPARATORS = /\s+[|\-–—·:]\s+/;
// Words that make a slogan, not a topic: a phrase that contains one is left out (content-v2).
const FILLER = new Set(['thing', 'things', 'something', 'anything', 'everything', 'really', 'well', 'done', 'made', 'make', 'selected', 'start', 'started',
  'one', 'two', 'three', 'four', 'five', 'good', 'great', 'better', 've', 're', 'll']);

/** Splits text into phrases at punctuation; title segments that are only the brand are dropped. */
function segments(text: string, brandStems: Set<string>): string[][] {
  return text.split(/[.,;:!?()[\]{}"“”|–—·&+]+|\s-\s|\sand\s/i)
    .map((part) => normalizeText(part).split(' ').filter(Boolean))
    .filter((words) => words.length > 0 && !words.every((word) => brandStems.has(stem(word))));
}

function phrasesOf(words: string[]): string[] {
  const found: string[] = [];
  for (let size = 2; size <= 3; size += 1) {
    for (let start = 0; start + size <= words.length; start += 1) {
      const gram = words.slice(start, start + size);
      if (STOPWORDS.has(gram[0]) || STOPWORDS.has(gram[gram.length - 1])) continue;
      if (gram.some((word) => word.length < 2 || /^\d+$/.test(word) || FILLER.has(word))) continue;
      const phrase = gram.join(' ');
      if (phrase.length <= 200) found.push(phrase);
    }
  }
  return found;
}

function fieldsOf(page: AuditPage): { field: CandidateField; text: string }[] {
  const items: { field: CandidateField; text: string }[] = [];
  if (page.title) items.push(...page.title.split(TITLE_SEPARATORS).map((text) => ({ field: 'title' as const, text })));
  if (page.meta_description) items.push({ field: 'description', text: page.meta_description });
  for (const heading of page.headings) {
    if (heading.landmark && SKIPPED_LANDMARKS.has(heading.landmark)) continue;
    if (heading.level === 1) items.push({ field: 'h1', text: heading.text });
    else if (heading.level <= 3) items.push({ field: 'subheading', text: heading.text });
  }
  return items;
}

export function extractCandidates(pages: AuditPage[], business: BusinessContext | null, brandTerms: string[]): Candidate[] {
  const businessItems = business ? [...business.productsServices, business.industry] : [];
  const brandStems = stemSet(...brandTerms);
  const found = new Map<string, { pages: Set<string>; occurrences: Record<CandidateField, number> }>();

  for (const page of pages) {
    if (page.fetch_status !== 'fetched' || page.http_status === null || page.http_status < 200 || page.http_status >= 300) continue;
    for (const { field, text } of fieldsOf(page)) {
      for (const words of segments(text, brandStems)) {
        for (const phrase of new Set(phrasesOf(words))) {
          const entry = found.get(phrase) ?? { pages: new Set<string>(), occurrences: { title: 0, description: 0, h1: 0, subheading: 0 } };
          entry.pages.add(page.id);
          entry.occurrences[field] += 1;
          found.set(phrase, entry);
        }
      }
    }
  }

  const candidates: Candidate[] = [];
  for (const [phrase, entry] of found) {
    const phraseStems = phrase.split(' ').map(stem);
    const terms = businessItems.filter((item) => [...stemSet(item)].some((value) => phraseStems.includes(value))).slice(0, 10);
    const prominent = entry.occurrences.title + entry.occurrences.h1 > 0;
    const relevance = terms.length > 0 ? 'business_match' : entry.pages.size >= 2 ? 'repeated_theme' : 'single_page';
    if (relevance === 'single_page' && !prominent) continue;
    candidates.push({ phrase, page_count: entry.pages.size, occurrences: entry.occurrences, page_ids: [...entry.pages].sort().slice(0, 20),
      business_terms: terms, relevance });
  }
  const rank = { business_match: 0, repeated_theme: 1, single_page: 2 };
  return candidates
    .sort((a, b) => rank[a.relevance] - rank[b.relevance] || b.page_count - a.page_count
      || (b.occurrences.title + b.occurrences.h1) - (a.occurrences.title + a.occurrences.h1) || a.phrase.localeCompare(b.phrase))
    .slice(0, MAX_CANDIDATES);
}
