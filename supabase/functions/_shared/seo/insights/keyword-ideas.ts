// Keyword ideas (ideas-v1) from the business context: each offering alone, with a target location and with a target
// customer. They are suggestions to consider, inferred by fixed rules: nobody was observed searching for them, and no
// volume, difficulty, cost or ranking is known. Coverage compares them with the audited pages (coverage.ts).
import { fetchedPages, type EngineContext } from './context.ts';
import { type Coverage, pageCoverage } from './coverage.ts';
import { normalizeText } from './text.ts';

export const IDEAS_VERSION = 'ideas-v1';
const LIMITS = { offerings: 10, locations: 3, audiences: 2, audienceWords: 5, phrase: 200 } as const;

export type KeywordIdea = {
  phrase: string;
  /** The offering the phrase belongs to, as written in the business context. */
  cluster: string;
  kind: 'service' | 'service_location' | 'service_audience';
  coverage: Coverage;
  target_page_id: string | null;
  missing_terms: string[];
};

export function keywordIdeas(context: EngineContext): KeywordIdea[] {
  const { business } = context.inputs;
  const pages = fetchedPages(context);
  if (!business || pages.length === 0) return [];
  const locations = business.targetLocations.map(normalizeText).filter(Boolean).slice(0, LIMITS.locations);
  const audiences = business.targetAudience.split(/[,;]/).map(normalizeText)
    .filter((item) => item && item.split(' ').length <= LIMITS.audienceWords).slice(0, LIMITS.audiences);
  const seen = new Set<string>();
  const ideas: KeywordIdea[] = [];
  for (const offering of business.productsServices.slice(0, LIMITS.offerings)) {
    const base = normalizeText(offering);
    const phrases: [string, KeywordIdea['kind']][] = [[base, 'service'],
      ...locations.map((item): [string, KeywordIdea['kind']] => [`${base} in ${item}`, 'service_location']),
      ...audiences.map((item): [string, KeywordIdea['kind']] => [`${base} for ${item}`, 'service_audience'])];
    for (const [phrase, kind] of phrases) {
      if (base.length < 2 || phrase.length > LIMITS.phrase || seen.has(phrase)) continue;
      seen.add(phrase);
      const match = pageCoverage(pages, phrase);
      ideas.push({ phrase, cluster: offering.slice(0, 200), kind, coverage: match.coverage, target_page_id: match.page?.id ?? null,
        missing_terms: match.missing.slice(0, 10) });
    }
  }
  return ideas;
}
