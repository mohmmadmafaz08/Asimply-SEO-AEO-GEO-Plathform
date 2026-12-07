import type { Effort, Intent, PageSource, Priority, RecommendationSource, RecommendationType, Relevance } from '@/src/lib/api/seoSchemas';

// Display rules: unavailable values read "—" with an explanation nearby, never 0. CTR = clicks ÷ impressions.
// Position is Google's impression-weighted average position (lower is better), never a live rank.

const INTEGER = new Intl.NumberFormat('en');
const COMPACT = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

export const NOT_AVAILABLE = '—';

export function formatCount(value: number | null | undefined, compact = false): string {
  if (value === null || value === undefined) return NOT_AVAILABLE;
  return compact && Math.abs(value) >= 10_000 ? COMPACT.format(value) : INTEGER.format(Math.round(value));
}

export function formatCtr(value: number | null | undefined): string {
  if (value === null || value === undefined) return NOT_AVAILABLE;
  return `${(value * 100).toFixed(value < 0.1 ? 1 : 0)}%`;
}

export function formatPosition(value: number | null | undefined): string {
  return value === null || value === undefined ? NOT_AVAILABLE : value.toFixed(1);
}

export type Delta = { text: string; direction: 'better' | 'worse' | 'same' | 'none'; label: string };

/** Change between periods. For position, a lower value is better, so a decrease reads as an improvement. */
export function delta(current: number | null | undefined, previous: number | null | undefined,
  kind: 'count' | 'ctr' | 'position'): Delta {
  if (current === null || current === undefined || previous === null || previous === undefined) {
    return { text: NOT_AVAILABLE, direction: 'none', label: 'No comparison available' };
  }
  const diff = current - previous;
  if (Math.abs(diff) < (kind === 'count' ? 0.5 : kind === 'ctr' ? 0.0005 : 0.05)) return { text: '0', direction: 'same', label: 'No change' };
  const sign = diff > 0 ? '+' : '−';
  const magnitude = Math.abs(diff);
  const text = kind === 'count' ? `${sign}${formatCount(magnitude, true)}`
    : kind === 'ctr' ? `${sign}${(magnitude * 100).toFixed(1)} pt` : `${sign}${magnitude.toFixed(1)}`;
  const better = kind === 'position' ? diff < 0 : diff > 0;
  const percent = kind === 'count' && previous > 0 ? ` (${sign}${Math.round((magnitude / previous) * 100)}%)` : '';
  return { text: text + percent, direction: better ? 'better' : 'worse',
    label: `${better ? 'Improved' : 'Declined'} by ${text.slice(1)}${kind === 'position' ? ' positions' : ''}` };
}

export const INTENT_LABELS: Record<Intent, string> = {
  informational: 'Informational', navigational: 'Navigational', commercial: 'Commercial', transactional: 'Transactional',
  mixed: 'Mixed', unknown: 'Unknown',
};

export const RELEVANCE_LABELS: Record<Relevance, string> = {
  business_match: 'Matches business context', repeated_theme: 'Repeated across pages', single_page: 'Single page',
};

export const SOURCE_LABELS: Record<PageSource, string> = {
  both: 'Search Console and audit', search_console: 'Search Console only', audit: 'Audit only',
};

export const RECOMMENDATION_LABELS: Record<RecommendationType, string> = {
  low_ctr: 'Low click-through rate',
  near_first_page: 'Near the first page',
  declining_performance: 'Declining performance',
  metadata_alignment: 'Metadata alignment',
  possible_overlap: 'Possible overlap',
  weak_metadata: 'Weak metadata',
  technical_issue_with_demand: 'Technical issue with demand',
  intent_mismatch: 'Intent mismatch',
  topic_coverage: 'Topic coverage',
  emerging_query: 'Emerging query',
  declining_query: 'Declining query',
  content_gap: 'Content gap',
  internal_link: 'Internal linking',
  indexing_conflict: 'Google indexing',
};

/** Opportunity categories (filter shortcuts over the types). */
export const RECOMMENDATION_CATEGORIES: { label: string; types: RecommendationType[] }[] = [
  { label: 'Keyword opportunities', types: ['low_ctr', 'near_first_page', 'emerging_query', 'metadata_alignment', 'intent_mismatch'] },
  { label: 'Content gaps', types: ['content_gap', 'topic_coverage'] },
  { label: 'Cannibalization', types: ['possible_overlap'] },
  { label: 'Performance changes', types: ['declining_performance', 'declining_query'] },
  { label: 'Internal linking', types: ['internal_link'] },
  { label: 'Technical and indexing', types: ['technical_issue_with_demand', 'weak_metadata', 'indexing_conflict'] },
];

export const EFFORT_LABELS: Record<Effort, string> = { low: 'Low effort', medium: 'Medium effort', high: 'High effort' };

export const EVIDENCE_SOURCE_LABELS: Record<RecommendationSource, string> = {
  search_console: 'Search Console (measured)',
  website_audit: 'Website Audit',
  business_context: 'Business context',
  intent_inference: 'Intent inference (rules)',
  content_candidates: 'Content candidates',
  url_inspection: 'Google URL Inspection',
  site_links: 'Internal links (latest audit)',
};

export const PRIORITY_LABELS: Record<Priority, string> = { high: 'High', medium: 'Medium', low: 'Low' };

export const SIGNAL_LABELS: Record<string, string> = {
  modifier: 'Modifier', question: 'Question word', brand: 'Brand term', offering: 'Offering', local: 'Location', landing_page: 'Landing page path',
};

export const GSC_ERROR_TEXT: Record<string, string> = {
  GOOGLE_AUTH_REVOKED: 'Google no longer accepts the authorization (revoked or expired). Reconnect Search Console.',
  GOOGLE_PERMISSION_DENIED: 'The Google account no longer has access to this property.',
  GSC_QUOTA_EXCEEDED: 'The Search Console quota was exhausted. The next synchronization can try again.',
  GOOGLE_UNAVAILABLE: 'Google was temporarily unavailable.',
  SYNC_STALLED: 'The synchronization stopped progressing and was ended.',
  DISPATCH_FAILED: 'The synchronization could not be queued.',
  DISCONNECTED: 'Search Console was disconnected during the synchronization.',
  PROPERTY_CHANGED: 'The property was changed during the synchronization.',
  INSPECTION_FAILED: 'The URL inspection failed.',
  GOOGLE_INVALID_RESPONSE: 'Google returned a result Asimply could not read.',
};
