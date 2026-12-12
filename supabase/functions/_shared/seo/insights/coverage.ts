// How well the audited pages name a phrase: the best page by its title, meta description and main heading. Body text is
// not stored, so "covered" means named in those places, never that the page answers the topic.
import { h1Of } from './context.ts';
import type { AuditPage } from './inputs.ts';
import { stem, stemSet, STOPWORDS, tokens } from './text.ts';

export type Coverage = 'covered' | 'partial' | 'none';
export type PageMatch = { coverage: Coverage; page: AuditPage | null; missing: string[] };

/** A page counts as the closest one only when it names at least half of the words. */
const PARTIAL_SHARE = 0.5;

export function pageCoverage(pages: AuditPage[], phrase: string): PageMatch {
  const words = [...new Map(tokens(phrase).filter((token) => token.length > 1 && !STOPWORDS.has(token)).map((token) => [stem(token), token])).entries()];
  const ranked = pages.map((page) => {
    const named = stemSet(page.title, page.meta_description, ...h1Of(page));
    const prominent = stemSet(page.title, ...h1Of(page));
    return { page, found: words.filter(([key]) => named.has(key)).length, prominent: words.filter(([key]) => prominent.has(key)).length,
      missing: words.filter(([key]) => !named.has(key)).map(([, word]) => word) };
  }).sort((a, b) => b.found - a.found || b.prominent - a.prominent || (a.page.depth ?? 99) - (b.page.depth ?? 99) || a.page.url.localeCompare(b.page.url));
  const best = ranked[0];
  if (!best || words.length === 0 || best.found / words.length < PARTIAL_SHARE) return { coverage: 'none', page: null, missing: words.map(([, word]) => word) };
  return { coverage: best.missing.length === 0 ? 'covered' : 'partial', page: best.page, missing: best.missing };
}
