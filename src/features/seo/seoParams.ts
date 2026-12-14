import { projectPath } from '@/src/features/workspace/sections';
import type { SearchType } from '@/src/lib/api/seoSchemas';

// SEO Intelligence URL state: the tab is a path segment, everything else a search parameter, so every view
// (range, comparison, filters, sort, open detail) can be linked and survives a reload.

export const SEO_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'performance', label: 'Search Performance' },
  { id: 'monitoring', label: 'Monitoring' },
  { id: 'updates', label: 'Algorithm Updates' },
  { id: 'keywords', label: 'Keywords' },
  { id: 'pages', label: 'Pages' },
  { id: 'opportunities', label: 'Opportunities' },
] as const;
export type SeoTabId = (typeof SEO_TABS)[number]['id'];
export const isSeoTab = (value: string | undefined): value is SeoTabId => SEO_TABS.some((tab) => tab.id === value);

export const RANGE_PRESETS = [7, 28, 90, 180, 365] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];
export const SEARCH_TYPES: SearchType[] = ['web', 'image', 'video', 'news'];
export const KEYWORD_VIEWS = ['queries', 'ideas', 'opportunities', 'content', 'saved', 'strategy'] as const;
export const CHANGE_KINDS = ['losses', 'gains', 'new', 'lost'] as const;
/** Alert lists: open (new and investigating), resolved, ignored or all. */
export const ALERT_VIEWS = ['open', 'resolved', 'ignored', 'all'] as const;
export type AlertView = (typeof ALERT_VIEWS)[number];
/** Algorithm updates (M8): the area of an open update, and the timeline filters. */
export const UPDATE_AREAS = ['impact', 'investigation', 'recovery'] as const;
export type UpdateArea = (typeof UPDATE_AREAS)[number];
export const UPDATE_TYPES = ['all', 'core', 'spam', 'incident', 'other'] as const;
export type UpdateTypeFilter = (typeof UPDATE_TYPES)[number];
export const UPDATE_STATUSES = ['all', 'ongoing', 'completed'] as const;
export type UpdateStatusFilter = (typeof UPDATE_STATUSES)[number];
/** A custom range is at most this long (the longest preset). */
export const MAX_CUSTOM_DAYS = 365;
export type ChangeKindParam = (typeof CHANGE_KINDS)[number];
export type KeywordView = (typeof KEYWORD_VIEWS)[number];

export type SeoSearch = {
  days: RangePreset;
  compare: boolean;
  type: SearchType;
  view: KeywordView;
  q: string;
  sort: string | null;
  intent: string[];
  relevance: string[];
  saved: boolean | null;
  tag: string | null;
  source: string | null;
  flags: string[];
  recType: string[];
  priority: string[];
  status: 'open' | 'no_longer_detected';
  query: string | null;
  page: string | null;
  rec: string | null;
  change: ChangeKindParam;
  cdim: 'query' | 'page';
  /** A custom range (both or neither); it replaces days when valid for the collected data. */
  from: string | null;
  to: string | null;
  event: string | null;
  alerts: AlertView;
  update: string | null;
  area: UpdateArea;
  utype: UpdateTypeFilter;
  ustatus: UpdateStatusFilter;
};

const DIGEST = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const list = (value: string | null, allowed?: readonly string[]) =>
  (value ?? '').split(',').map((item) => item.trim()).filter((item) => item && (!allowed || allowed.includes(item))).slice(0, 10);

export const INTENTS = ['informational', 'navigational', 'commercial', 'transactional', 'mixed', 'unknown'] as const;
export const RELEVANCES = ['business_match', 'repeated_theme', 'single_page'] as const;
export const PAGE_FLAGS = ['issues', 'opportunities', 'declining'] as const;
export const RECOMMENDATION_TYPES = ['low_ctr', 'near_first_page', 'declining_performance', 'metadata_alignment', 'possible_overlap',
  'weak_metadata', 'technical_issue_with_demand', 'intent_mismatch', 'topic_coverage', 'emerging_query', 'declining_query', 'content_gap',
  'internal_link', 'indexing_conflict'] as const;
export const PRIORITIES = ['high', 'medium', 'low'] as const;

export function parseSeoSearch(params: URLSearchParams): SeoSearch {
  const days = Number(params.get('days'));
  const type = params.get('type');
  const view = params.get('view');
  const saved = params.get('saved');
  const query = params.get('query');
  const page = params.get('page');
  const rec = params.get('rec');
  const event = params.get('event');
  const update = params.get('update');
  const pick = <T extends string>(name: string, allowed: readonly T[], fallback: T): T =>
    ((allowed as readonly string[]).includes(params.get(name) ?? '') ? (params.get(name) as T) : fallback);
  const from = params.get('from');
  const to = params.get('to');
  const custom = from !== null && to !== null && DATE.test(from) && DATE.test(to) && from <= to;
  return {
    days: (RANGE_PRESETS as readonly number[]).includes(days) ? (days as RangePreset) : 28,
    compare: params.get('compare') !== 'none',
    type: SEARCH_TYPES.includes(type as SearchType) ? (type as SearchType) : 'web',
    view: (KEYWORD_VIEWS as readonly string[]).includes(view ?? '') ? (view as KeywordView) : 'queries',
    q: (params.get('q') ?? '').slice(0, 200),
    sort: params.get('sort')?.slice(0, 40) || null,
    intent: list(params.get('intent'), INTENTS),
    relevance: list(params.get('relevance'), RELEVANCES),
    saved: saved === 'yes' ? true : saved === 'no' ? false : null,
    tag: /^[a-z0-9][a-z0-9 _-]{0,29}$/.test(params.get('tag') ?? '') ? params.get('tag') : null,
    source: params.get('source')?.slice(0, 40) || null,
    flags: list(params.get('flags'), PAGE_FLAGS),
    recType: list(params.get('rtype'), RECOMMENDATION_TYPES),
    priority: list(params.get('priority'), PRIORITIES),
    status: params.get('status') === 'no_longer_detected' ? 'no_longer_detected' : 'open',
    query: query && DIGEST.test(query) ? query : null,
    page: page && DIGEST.test(page) ? page : null,
    rec: rec && UUID.test(rec) ? rec : null,
    change: (CHANGE_KINDS as readonly string[]).includes(params.get('change') ?? '') ? (params.get('change') as ChangeKindParam) : 'losses',
    cdim: params.get('cdim') === 'page' ? 'page' : 'query',
    from: custom ? from : null,
    to: custom ? to : null,
    event: event && UUID.test(event) ? event : null,
    alerts: (ALERT_VIEWS as readonly string[]).includes(params.get('alerts') ?? '') ? (params.get('alerts') as AlertView) : 'open',
    update: update && UUID.test(update) ? update : null,
    area: pick('area', UPDATE_AREAS, 'impact'),
    utype: pick('utype', UPDATE_TYPES, 'all'),
    ustatus: pick('ustatus', UPDATE_STATUSES, 'all'),
  };
}

export type SeoSearchChange = Partial<Record<keyof SeoSearch, string | string[] | number | boolean | null>>;

const PARAM_NAMES: Partial<Record<keyof SeoSearch, string>> = { recType: 'rtype' };
const DEFAULTS: Partial<Record<string, string>> = { days: '28', compare: 'previous', type: 'web', view: 'queries', status: 'open',
  change: 'losses', cdim: 'query', alerts: 'open', area: 'impact', utype: 'all', ustatus: 'all' };

function encode(key: keyof SeoSearch, value: SeoSearchChange[keyof SeoSearch]): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (Array.isArray(value)) return value.length ? value.join(',') : null;
  if (key === 'compare') return value ? 'previous' : 'none';
  if (key === 'saved') return value === true ? 'yes' : value === false ? 'no' : null;
  return String(value);
}

/** Applies a change to the current parameters. Changing a filter, sort or view clears an open detail only if asked. */
export function applySeoChange(params: URLSearchParams, change: SeoSearchChange): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(change) as [keyof SeoSearch, SeoSearchChange[keyof SeoSearch]][]) {
    const name = PARAM_NAMES[key] ?? key;
    const encoded = encode(key, value);
    if (encoded === null || encoded === DEFAULTS[name]) next.delete(name);
    else next.set(name, encoded);
  }
  return next;
}

/** The parameters that stay when moving between tabs: the reporting scope only. */
export function seoPath(projectId: string, tab: SeoTabId = 'overview', keep?: URLSearchParams, extra: SeoSearchChange = {}): string {
  const scope = new URLSearchParams();
  for (const name of ['days', 'compare', 'type', 'from', 'to']) {
    const value = keep?.get(name);
    if (value) scope.set(name, value);
  }
  const query = applySeoChange(scope, extra).toString();
  const base = tab === 'overview' ? projectPath(projectId, 'seo') : `${projectPath(projectId, 'seo')}/${tab}`;
  return query ? `${base}?${query}` : base;
}
