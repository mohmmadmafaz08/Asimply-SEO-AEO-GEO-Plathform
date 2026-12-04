import type { PageFilters, PageSort } from '@/src/lib/api/auditApi';

// Pages list filters (kept in the URL) and plain-language labels for stored page observations. Filtering, sorting and
// counting happen on the server (audit_pages, audit_run_overview).

export const STATUS_CLASSES = ['2xx', '3xx', '4xx', '5xx', 'failed', 'unknown'] as const;
export type StatusClass = (typeof STATUS_CLASSES)[number];
export const STATUS_CLASS_LABELS: Record<StatusClass, string> = {
  '2xx': '2xx success', '3xx': '3xx redirect', '4xx': '4xx client error', '5xx': '5xx server error', failed: 'Not fetched', unknown: 'Status not reported',
};

export const INDEXABILITY_STATES = ['indexable', 'non_indexable', 'unknown', 'not_collected'] as const;
export type IndexabilityState = (typeof INDEXABILITY_STATES)[number];
export const INDEXABILITY_LABELS: Record<IndexabilityState, string> = {
  indexable: 'Indexable', non_indexable: 'Not indexable', unknown: 'Unknown', not_collected: 'Not collected',
};
/** Technical indexability is read from the page; it is never proof that a search engine indexed the page. */
export const INDEXABILITY_NOTE = 'Technical signals read from the page during this analysis, not search engine index status (that needs Search Console, which is not connected).';

export type PageListFilters = {
  query: string;
  statuses: StatusClass[];
  indexability: IndexabilityState[];
  sitemap: 'in' | 'out' | null;
  withFindings: boolean;
  sort: PageSort;
};

export const EMPTY_PAGE_FILTERS: PageListFilters = { query: '', statuses: [], indexability: [], sitemap: null, withFindings: false, sort: 'url' };

export const PAGE_SORTS: { id: PageSort; label: string }[] = [
  { id: 'url', label: 'URL (A–Z)' }, { id: 'http_status', label: 'HTTP status' }, { id: 'findings', label: 'Most findings' }, { id: 'words', label: 'Most words' },
];

const isStatus = (value: string): value is StatusClass => (STATUS_CLASSES as readonly string[]).includes(value);
const isIndexability = (value: string): value is IndexabilityState => (INDEXABILITY_STATES as readonly string[]).includes(value);
const list = <T extends string>(value: string | null, allowed: (candidate: string) => candidate is T): T[] =>
  (value ? [...new Set(value.split(',').filter(allowed))] : []);

/** Pages filters from the URL (prefixed "p", so they never mix with the issue filters). Malformed values are dropped. */
export function parsePageFilters(params: URLSearchParams): PageListFilters {
  const sitemap = params.get('psitemap');
  const sort = PAGE_SORTS.find((option) => option.id === params.get('psort'))?.id;
  return {
    query: (params.get('pq') ?? '').slice(0, 200),
    statuses: list(params.get('pstatus'), isStatus),
    indexability: list(params.get('pindex'), isIndexability),
    sitemap: sitemap === 'in' || sitemap === 'out' ? sitemap : null,
    withFindings: params.get('pfindings') === '1',
    sort: sort ?? EMPTY_PAGE_FILTERS.sort,
  };
}

export function writePageFilters(params: URLSearchParams, filters: PageListFilters): void {
  if (filters.query.trim()) params.set('pq', filters.query);
  if (filters.statuses.length) params.set('pstatus', filters.statuses.join(','));
  if (filters.indexability.length) params.set('pindex', filters.indexability.join(','));
  if (filters.sitemap) params.set('psitemap', filters.sitemap);
  if (filters.withFindings) params.set('pfindings', '1');
  if (filters.sort !== EMPTY_PAGE_FILTERS.sort) params.set('psort', filters.sort);
}

export function hasPageFilters(filters: PageListFilters): boolean {
  return filters.query.trim() !== '' || filters.statuses.length > 0 || filters.indexability.length > 0 || filters.sitemap !== null || filters.withFindings;
}

/** The server query; lists are sorted so equal filters share one cache entry. */
export function pageQuery(filters: PageListFilters): PageFilters {
  return {
    q: filters.query.trim() || undefined,
    status_class: [...filters.statuses].sort(),
    indexability: [...filters.indexability].sort(),
    in_sitemap: filters.sitemap === null ? undefined : filters.sitemap === 'in',
    has_findings: filters.withFindings || undefined,
  };
}

const REASONS: Record<string, string> = {
  noindex_meta_rendered: 'A robots meta tag in the rendered page says noindex',
  noindex_meta_source: 'A robots meta tag in the source HTML says noindex',
  noindex_header: 'The X-Robots-Tag response header says noindex',
  canonical_points_elsewhere: 'The canonical link names another page',
  non_2xx_status: 'The page answered with a status other than 2xx',
  other: 'Another reason (not yet described here)',
};

/** A stored indexability reason in plain language; unknown codes are shown as stored. */
export function indexabilityReason(reason: string): string {
  const status = /^http_status_(\d{3})$/.exec(reason);
  if (status) return `The page answered with HTTP ${status[1]} (not 2xx)`;
  return REASONS[reason] ?? reason;
}

export const CANONICAL_LABELS: Record<string, string> = {
  self: 'Points to this page', other: 'Points to another page', missing: 'No canonical link', multiple: 'Several different canonical links',
  invalid: 'Canonical link could not be read', not_collected: 'Not collected',
};

/** Signal families the crawler records (supabase/functions/_shared/crawl/page-builder.ts), in display order. */
export const SIGNAL_FAMILIES: { id: string; label: string }[] = [
  { id: 'rendered_head', label: 'Page head (rendered)' }, { id: 'source_head', label: 'Page head (source HTML)' },
  { id: 'response_headers', label: 'Response headers' }, { id: 'redirects', label: 'Redirects' }, { id: 'headings', label: 'Headings' },
  { id: 'links', label: 'Links' }, { id: 'content', label: 'Main content' }, { id: 'structured_data', label: 'Structured data' },
  { id: 'images', label: 'Images' }, { id: 'questions', label: 'Questions' }, { id: 'entities', label: 'Entities' },
];

export type ObservationState = 'measured' | 'truncated' | 'unavailable' | 'not_checked';
export const OBSERVATION_LABELS: Record<ObservationState, { label: string; meaning: string }> = {
  measured: { label: 'Measured', meaning: 'Read in full during this analysis.' },
  truncated: { label: 'Truncated', meaning: 'Read in part: the page exceeded a size limit, so the value is incomplete.' },
  unavailable: { label: 'Unavailable', meaning: 'Collection failed for this page, so nothing was read.' },
  not_checked: { label: 'Not checked', meaning: 'Not collected by this analysis or this engine.' },
};

/** The state of one stored signal family. Homepage-only pages predate signal tracking: their values were read in full. */
export function observationState(signals: Record<string, string> | null, fetchFailed: boolean, family: string): ObservationState {
  if (fetchFailed) return 'unavailable';
  if (signals === null) return 'measured';
  const state = signals[family];
  if (state === 'collected') return 'measured';
  if (state === 'truncated' || state === 'unavailable') return state;
  return 'not_checked';
}

export const WORD_SOURCE_LABELS: Record<string, string> = {
  html: 'Counted in the main content of the rendered HTML',
  provider_markdown: 'Estimated from the rendering service’s text version (HTML was not available)',
  none: 'No text version was available',
};
