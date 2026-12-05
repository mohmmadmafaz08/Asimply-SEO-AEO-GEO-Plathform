import { categorySchema, type FindingCategory, type FindingSeverity, severitySchema } from '@/src/lib/api/auditSchemas';
import type { ComparisonClass, ComparisonSort } from '@/src/lib/api/auditComparisonApi';
import { projectPath } from '@/src/features/workspace/sections';
import { COMPARISON_CLASSES } from './comparisonModel';

/**
 * Comparison state kept in the URL (/audit/compare): the baseline (older) and current (newer) run, the explorer
 * filters and the open item. Parameters are prefixed so they never collide with the other audit views. Malformed
 * values are dropped; a run id is never replaced by another one here (see resolvePair).
 */
export type CompareSource = 'website' | 'limitations' | 'all';
export type CompareFilters = {
  classes: ComparisonClass[]; severities: FindingSeverity[]; categories: FindingCategory[]; query: string; source: CompareSource; sort: ComparisonSort;
};
export type CompareSearch = { baseId: string | null; currentId: string | null; filters: CompareFilters; item: string | null };
export type CompareFiltersChange = (latest: CompareFilters) => CompareFilters;

export const EMPTY_COMPARE_FILTERS: CompareFilters = { classes: [], severities: [], categories: [], query: '', source: 'website', sort: 'class' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FINGERPRINT = /^[0-9a-f]{64}$/;
const id = (value: string | null) => (value && UUID.test(value) ? value.toLowerCase() : null);
const list = <T extends string>(value: string | null, allowed: (candidate: string) => candidate is T): T[] =>
  value ? [...new Set(value.split(',').filter(allowed))] : [];
const isClass = (value: string): value is ComparisonClass => (COMPARISON_CLASSES as readonly string[]).includes(value);
const isSeverity = (value: string): value is FindingSeverity => severitySchema.safeParse(value).success;
const isCategory = (value: string): value is FindingCategory => categorySchema.safeParse(value).success;

export function parseCompareSearch(params: URLSearchParams): CompareSearch {
  const source = params.get('csource');
  const sort = params.get('csort');
  const item = params.get('item');
  return {
    baseId: id(params.get('base')),
    currentId: id(params.get('current')),
    filters: {
      classes: list(params.get('cclass'), isClass),
      severities: list(params.get('cseverity'), isSeverity),
      categories: list(params.get('ccategory'), isCategory),
      query: (params.get('cq') ?? '').slice(0, 200),
      source: source === 'limitations' || source === 'all' ? source : 'website',
      sort: sort === 'severity' || sort === 'title' ? sort : 'class',
    },
    item: item && FINGERPRINT.test(item) ? item : null,
  };
}

export function compareSearchParams(state: Partial<CompareSearch>): URLSearchParams {
  const params = new URLSearchParams();
  if (state.baseId) params.set('base', state.baseId);
  if (state.currentId) params.set('current', state.currentId);
  const filters = state.filters;
  if (filters?.classes.length) params.set('cclass', filters.classes.join(','));
  if (filters?.severities.length) params.set('cseverity', filters.severities.join(','));
  if (filters?.categories.length) params.set('ccategory', filters.categories.join(','));
  if (filters?.query.trim()) params.set('cq', filters.query);
  if (filters && filters.source !== 'website') params.set('csource', filters.source);
  if (filters && filters.sort !== 'class') params.set('csort', filters.sort);
  if (state.item) params.set('item', state.item);
  return params;
}

export type CompareChange = Partial<CompareSearch> | ((latest: CompareSearch) => Partial<CompareSearch>);

export function applyCompareChange(latest: URLSearchParams, change: CompareChange): URLSearchParams {
  const current = parseCompareSearch(latest);
  return compareSearchParams({ ...current, ...(typeof change === 'function' ? change(current) : change) });
}

export function comparePath(projectId: string, state: Partial<CompareSearch> = {}): string {
  const search = compareSearchParams(state).toString();
  return `${projectPath(projectId, 'audit')}/compare${search ? `?${search}` : ''}`;
}

/** The server filters for the explorer state ('all' sends no source filter). */
export function comparisonQuery(filters: CompareFilters) {
  return {
    class: [...filters.classes].sort(), severity: [...filters.severities].sort(), category: [...filters.categories].sort(),
    q: filters.query.trim() || undefined, source: filters.source === 'all' ? undefined : filters.source,
  };
}
