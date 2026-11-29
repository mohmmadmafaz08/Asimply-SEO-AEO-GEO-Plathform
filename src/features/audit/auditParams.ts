import { categorySchema, type FindingCategory, type FindingSeverity, severitySchema } from '@/src/lib/api/auditApi';
import { projectPath } from '@/src/features/workspace/sections';
import { EMPTY_FILTERS, type FindingFilters } from './model';

export const AUDIT_TABS = [
  { id: 'overview', label: 'Audit Overview' },
  { id: 'issues', label: 'Issues' },
  { id: 'pages', label: 'Pages' },
  { id: 'history', label: 'Analysis History' },
] as const;

export type AuditTabId = (typeof AUDIT_TABS)[number]['id'];

export function isAuditTab(value: string | undefined | null): value is AuditTabId {
  return AUDIT_TABS.some((tab) => tab.id === value);
}

export type AuditSearch = {
  runId: string | null;
  findingId: string | null;
  pageId: string | null;
  filters: FindingFilters;
  pageNumber: number;
};

/** A partial state, or a function of the latest state (for changes that depend on it, like toggles). */
export type AuditSearchChange = Partial<AuditSearch> | ((latest: AuditSearch) => Partial<AuditSearch>);

/** A change to the filters computed from the latest filters, never from a rendered copy. */
export type FiltersChange = (latest: FindingFilters) => FindingFilters;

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

/** Reads audit state from the URL. Unknown or malformed values fall back to defaults. */
export function parseAuditSearch(params: URLSearchParams): AuditSearch {
  const pageNumber = Number(params.get('p'));
  return {
    runId: idParam(params.get('run')),
    findingId: idParam(params.get('finding')),
    pageId: idParam(params.get('page')),
    filters: {
      query: (params.get('q') ?? '').slice(0, 200),
      severities: listParam(params.get('severity'), isSeverity),
      categories: listParam(params.get('category'), isCategory),
      sort: params.get('sort') === 'title' ? 'title' : EMPTY_FILTERS.sort,
    },
    pageNumber: Number.isInteger(pageNumber) && pageNumber > 0 ? pageNumber : 1,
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
  if (filters && filters.sort !== EMPTY_FILTERS.sort) params.set('sort', filters.sort);
  if (state.pageNumber && state.pageNumber > 1) params.set('p', String(state.pageNumber));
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
