import type { SeoKeywordIdea } from '@/src/lib/api/seoSchemas';

export const COVERAGE_LABELS: Record<SeoKeywordIdea['coverage'], string> = { covered: 'Named on a page', partial: 'Partly named', none: 'Not on the site' };
export const IDEA_KIND_LABELS: Record<SeoKeywordIdea['kind'], string> = { service: 'Your service', service_location: 'Service and location',
  service_audience: 'Service and customer' };

const quotedList = (terms: string[]) => terms.map((term) => `“${term}”`).join(', ');

/** What to do about one idea. Locations and customers are only worth naming where they are true. */
export function ideaAction(idea: Pick<SeoKeywordIdea, 'kind' | 'coverage' | 'missing_terms' | 'cluster'>): string {
  if (idea.coverage === 'covered') return 'Check that the page answers what someone searching this wants to know.';
  if (idea.coverage === 'none') {
    return idea.kind === 'service' ? `If you offer it, create a page about ${idea.cluster}.` : `Cover it on a page about ${idea.cluster}, once that page exists.`;
  }
  const missing = quotedList(idea.missing_terms);
  if (idea.kind === 'service') return `Name ${missing} in this page’s title and main heading, or give the service its own page.`;
  return `Name ${missing} on this page, where it is true for your business.`;
}

/** Ideas grouped by offering, in the order of the business context. */
export function groupIdeas(items: SeoKeywordIdea[]): { cluster: string; items: SeoKeywordIdea[] }[] {
  const groups = new Map<string, SeoKeywordIdea[]>();
  for (const item of items) groups.set(item.cluster, [...(groups.get(item.cluster) ?? []), item]);
  return [...groups].map(([cluster, group]) => ({ cluster, items: group }));
}
