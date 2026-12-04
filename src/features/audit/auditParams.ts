import {
  categorySchema, type EvidenceLevel, evidenceLevelSchema, type FindingCategory, type FindingSeverity, severitySchema,
} from '@/src/lib/api/auditSchemas';
import { projectPath } from '@/src/features/workspace/sections';
import { EMPTY_FILTERS, type FindingFilters } from './model';
import { type PageListFilters, parsePageFilters, writePageFilters } from './pageModel';
import { type LinkListFilters, parseLinkSearch, writeLinkSearch } from './linkOutcomes';

export const AUDIT_TABS = [
  { id: 'overview', label: 'Audit Overview' },
  { id: 'issues', label: 'Issues' },
  { id: 'pages', label: 'Pages' },
  { id: 'links', label: 'Links' },
  { id: 'indexability', label: 'Indexability' },
  { id: 'history', label: 'Analysis History' },
] as const;

export type AuditTabId = (typeof AUDIT_TABS)[number]['id'];

export function isAuditTab(value: string | undefined | null): value is AuditTabId {
  return AUDIT_TABS.some((tab) => tab.id === value);
}

/**
 * Audit state kept in the URL: the run, open detail panels, the issue filters and the pages filters. The position within
 * a list is not: it is a server cursor, so a refresh returns to the first page.
 */
export type AuditSearch = {
  runId: string | null;
  findingId: string | null;
  pageId: string | null;
  filters: FindingFilters;
  /** Pages list filters (Pages tab). */
  pages: PageListFilters;
  /** The open link target panel (check id) and the Links tab filters. */
  targetId: number | null;
  links: LinkListFilters;
};

/** A partial state, or a function of the latest state (for changes that depend on it, like toggles). */
export type AuditSearchChange = Partial<AuditSearch> | ((latest: AuditSearch) => Partial<AuditSearch>);

/** A change to the filters computed from the latest filters, never from a rendered copy. */
export type FiltersChange = (latest: FindingFilters) => FindingFilters;
export type PageFiltersChange = (latest: PageListFilters) => PageListFilters;
export type LinkFiltersChange = (latest: LinkListFilters) => LinkListFilters;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function idParam(value: string | null): string | null {
  return value && UUID.test(value) ? value : null;
}

function listParam<T extends string>(value: string | null, allowed: (candidate: string) => candidate is T): T[] {
  if (!value) return [];
  return [...new Set(value.split(',').filter(allowed))];
}

const isSeverity = (value: string): value is FindingSeverity => severitySchema.safeParse(value).success;
const isCategory = (value: string): value is FindingCategory => categorySchema.safeParse(value).success;
const isEvidence = (value: string): value is EvidenceLevel => evidenceLevelSchema.safeParse(value).success;
/** The server's rule id pattern (audit_internal.finding_query); lists are capped at its limit of 50 values. */
const isRuleId = (value: string): value is string => /^[a-z0-9_.-]{1,80}$/.test(value);

/** Reads audit state from the URL. Unknown or malformed values fall back to defaults. */
export function parseAuditSearch(params: URLSearchParams): AuditSearch {
  const source = params.get('source');
  const origin = params.get('origin');
  return {
    runId: idParam(params.get('run')),
    findingId: idParam(params.get('finding')),
    pageId: idParam(params.get('page')),
    filters: {
      query: (params.get('q') ?? '').slice(0, 200),
      severities: listParam(params.get('severity'), isSeverity),
      categories: listParam(params.get('category'), isCategory),
      source: source === 'website' || source === 'limitations' ? source : null,
      origin: origin === 'page_rule' || origin === 'site_rule' ? origin : null,
      rules: listParam(params.get('rule'), isRuleId).slice(0, 50),
      evidence: listParam(params.get('evidence'), isEvidence),
      sort: params.get('sort') === 'title' ? 'title' : EMPTY_FILTERS.sort,
    },
    pages: parsePageFilters(params),
    ...parseLinkSearch(params),
  };
}

/** Writes audit state to URL parameters, omitting defaults so URLs stay short. */
export function auditSearchParams(state: Partial<AuditSearch>): URLSearchParams {
  const params = new URLSearchParams();
  if (state.runId) params.set('run', state.runId);
  if (state.findingId) params.set('finding', state.findingId);
  if (state.pageId) params.set('page', state.pageId);
  const filters = state.filters;
  // Stored as typed (matching trims): the search box shows this value, so trimming here
  // would delete a space the moment it is typed and block multi-word searches.
  if (filters?.query.trim()) params.set('q', filters.query);
  if (filters?.severities.length) params.set('severity', filters.severities.join(','));
  if (filters?.categories.length) params.set('category', filters.categories.join(','));
  if (filters?.source) params.set('source', filters.source);
  if (filters?.origin) params.set('origin', filters.origin);
  if (filters?.rules.length) params.set('rule', filters.rules.join(','));
  if (filters?.evidence.length) params.set('evidence', filters.evidence.join(','));
  if (filters && filters.sort !== EMPTY_FILTERS.sort) params.set('sort', filters.sort);
  if (state.pages) writePageFilters(params, state.pages);
  writeLinkSearch(params, state.targetId, state.links);
  return params;
}

/** Applies a change to the latest URL state and returns the new parameters. */
export function applyAuditChange(latest: URLSearchParams, change: AuditSearchChange): URLSearchParams {
  const current = parseAuditSearch(latest);
  return auditSearchParams({ ...current, ...(typeof change === 'function' ? change(current) : change) });
}

export function auditPath(projectId: string, tab: AuditTabId = 'overview', state: Partial<AuditSearch> = {}): string {
  const base = tab === 'overview' ? projectPath(projectId, 'audit') : `${projectPath(projectId, 'audit')}/${tab}`;
  const search = auditSearchParams(state).toString();
  return search ? `${base}?${search}` : base;
}
