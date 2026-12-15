import type { Competitor, CompetitorOverview } from '@/src/lib/api/competitorSchemas';
import type { CompetitorSearch, CompetitorSearchChange, CompetitorTabId } from './competitorParams';
import { MAX_COMPETITORS } from './format';

/** What every Competitors area receives from the page. */
export type CompetitorView = {
  projectId: string;
  organizationId: string;
  domain: string;
  canEdit: boolean;
  overview: CompetitorOverview;
  search: CompetitorSearch;
  update: (change: CompetitorSearchChange) => void;
  href: (tab: CompetitorTabId, change?: CompetitorSearchChange) => string;
  /** Opens the add dialog, filled with an address from the business context when given. */
  onAdd: (url?: string) => void;
  onEdit: (competitor: Competitor) => void;
};

function siteName(value: string): string | null {
  try {
    return new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** Addresses the team wrote in the business context that are not on the list yet. They need a person's confirmation. */
export function pendingSuggestions(overview: Pick<CompetitorOverview, 'competitors' | 'suggested'>, ownDomain: string): { url: string; domain: string }[] {
  const known = new Set([...overview.competitors.map((item) => item.domain), siteName(ownDomain)]);
  const out = new Map<string, string>();
  for (const url of overview.suggested) {
    const domain = siteName(url);
    if (domain && !known.has(domain) && !out.has(domain)) out.set(domain, url);
  }
  return [...out].map(([domain, url]) => ({ url, domain }));
}

export const canAddMore = (overview: Pick<CompetitorOverview, 'competitors'>) => overview.competitors.length < MAX_COMPETITORS;
