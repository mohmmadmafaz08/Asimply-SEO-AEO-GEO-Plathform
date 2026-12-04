import type { AuditOverview, FindingCategory } from '@/src/lib/api/auditSchemas';
import type { Measured, Tone } from './overviewModel';
import { CANONICAL_LABELS, indexabilityReason } from './pageModel';

// The Indexability view: technical signals read from the pages of one site run, from the server's exact counts.
// Technical indexability is never presented as proof that a search engine indexed a page.

export const INDEXABILITY_DISCLAIMER =
  'Technical indexability is not proof of Google indexing. These are signals read from each page during this analysis ' +
  '(status, robots directives, canonical links); whether a search engine indexed a page needs Search Console, which is not connected.';

const CANONICAL_TONES: Record<string, Tone> = { self: 'success', other: 'low', missing: 'muted', multiple: 'medium', invalid: 'medium', not_collected: 'muted' };

/** Canonical kinds in a fixed order, for distribution(). */
export const CANONICAL: Record<string, { label: string; tone: Tone }> = Object.fromEntries(
  Object.entries(CANONICAL_LABELS).map(([kind, label]) => [kind, { label, tone: CANONICAL_TONES[kind] ?? 'muted' }]),
);

export const ROBOTS_STATUS: Record<string, string> = { found: 'Found and applied', not_found: 'None (everything allowed)', error: 'Could not be read' };

export type ReasonRow = { key: string; label: string; pages: number };

/** Pages per stored reason, most pages first (a page with several reasons counts under each). */
export function reasonRows(byReason: Record<string, number>): ReasonRow[] {
  return Object.entries(byReason).filter(([, pages]) => pages > 0)
    .map(([key, pages]) => ({ key, label: indexabilityReason(key), pages }))
    .sort((a, b) => b.pages - a.pages || a.label.localeCompare(b.label, 'en'));
}

/** Pages the crawl did not request because robots.txt disallowed them. */
export function robotsSkippedPages(overview: AuditOverview): Measured<number> {
  if (!overview.summary) return { kind: 'unavailable', reason: 'This analysis did not reach its final summary.' };
  return { kind: 'measured', value: overview.summary.crawl_limitations.skipped_by_reason.robots ?? 0 };
}

/** Finding categories that belong to this view, with the label used for their Issues link. */
export const INDEXABILITY_CATEGORIES: { category: FindingCategory; label: string }[] = [
  { category: 'indexability', label: 'Indexability and noindex' },
  { category: 'canonical', label: 'Canonical links' },
  { category: 'international', label: 'Language versions (hreflang)' },
  { category: 'structured_data', label: 'Structured data' },
];

export const ROBOTS_LINKED_RULE = 'indexability.blocked_by_robots_but_linked';
