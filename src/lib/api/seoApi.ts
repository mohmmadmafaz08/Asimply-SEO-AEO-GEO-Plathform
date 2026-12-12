import type { ApiResult } from '@/src/lib/types';
import { apiErr } from './client';
import { callAudit, compactFilters, type PageRequest, pageArgs, pageRequestError, type RpcOptions, validIds } from './auditRpc';
import {
  candidatesSchema, type ChangeKind, changesSchema, keywordIdeasSchema, pageDetailSchema, pagesSchema, performanceSchema, queryDetailSchema, recommendationDetailSchema,
  recommendationListSchema, rowsSchema, savedKeywordsSchema, type SearchType, type SeoCandidates, type SeoChanges, type SeoKeywordIdeas, type SeoPageDetail, type SeoPages,
  type SeoPerformance, type SeoQueryDetail, type SeoRecommendation, type SeoRecommendationList, type SeoRows, type SeoSavedKeywords,
  type SeoStatus, statusSchema,
} from './seoSchemas';

// SEO Intelligence reads (public.seo_* RPCs, security invoker under RLS). Not found (unknown id, another project or
// another tenant) is null. Ranges are calendar dates; the comparison range is optional and validated by the server.

export type SeoRange = { start: string; end: string; compareStart: string | null; compareEnd: string | null };
export type SeoScope = { searchType: SearchType; range: SeoRange };

const DIGEST = /^[0-9a-f]{64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function rangeError({ range }: SeoScope): string | null {
  const dates = [range.start, range.end, range.compareStart, range.compareEnd].filter((value): value is string => value !== null);
  return dates.every((value) => DATE.test(value)) ? null : 'INVALID_RANGE';
}

function scopeArgs({ searchType, range }: SeoScope) {
  return { p_search_type: searchType, p_start: range.start, p_end: range.end, p_compare_start: range.compareStart, p_compare_end: range.compareEnd };
}

const invalid = <T>(code: string): ApiResult<T> => apiErr(code, 'The request was not valid.', false);

export function getSeoStatus(projectId: string, options: RpcOptions = {}): Promise<ApiResult<SeoStatus | null>> {
  if (!validIds(projectId)) return Promise.resolve(invalid('INVALID_PROJECT_ID'));
  return callAudit('seo_status', { p_project_id: projectId }, statusSchema, options);
}

export function getSeoPerformance(projectId: string, scope: SeoScope, options: RpcOptions = {}): Promise<ApiResult<SeoPerformance | null>> {
  const problem = !validIds(projectId) ? 'INVALID_PROJECT_ID' : rangeError(scope);
  if (problem) return Promise.resolve(invalid(problem));
  return callAudit('seo_performance', { p_project_id: projectId, ...scopeArgs(scope) }, performanceSchema, options);
}

export type RowDimension = 'query' | 'page' | 'country' | 'device';
export type RowSort = 'clicks' | 'impressions' | 'ctr' | 'position' | 'clicks_change' | 'impressions_change' | 'key';
export type RowFilters = { q?: string; intent?: string[]; saved?: boolean };

export function getSeoRows(projectId: string, scope: SeoScope, dimension: RowDimension,
  input: { filters: RowFilters; sort: RowSort } & PageRequest, options: RpcOptions = {}): Promise<ApiResult<SeoRows | null>> {
  const problem = !validIds(projectId) ? 'INVALID_PROJECT_ID' : rangeError(scope) ?? pageRequestError(input);
  if (problem) return Promise.resolve(invalid(problem));
  return callAudit('seo_rows', { p_project_id: projectId, ...scopeArgs(scope), p_dimension: dimension,
    p_filters: compactFilters(input.filters), p_sort: input.sort, ...pageArgs(input) }, rowsSchema, options);
}

export function getSeoQuery(projectId: string, scope: SeoScope, queryHash: string, options: RpcOptions = {}): Promise<ApiResult<SeoQueryDetail | null>> {
  const problem = !validIds(projectId) || !DIGEST.test(queryHash) ? 'INVALID_FILTER' : rangeError(scope);
  if (problem) return Promise.resolve(invalid(problem));
  const { p_search_type, ...dates } = scopeArgs(scope);
  return callAudit('seo_query', { p_project_id: projectId, p_search_type, p_query_hash: queryHash, ...dates }, queryDetailSchema, options);
}

export type SeoPageSort = 'clicks' | 'impressions' | 'position' | 'clicks_change' | 'findings' | 'url';
export type SeoPageFilters = { q?: string; source?: 'both' | 'search_console' | 'audit'; issues?: boolean; opportunities?: boolean; declining?: boolean };

export function getSeoPages(projectId: string, scope: SeoScope, input: { filters: SeoPageFilters; sort: SeoPageSort } & PageRequest,
  options: RpcOptions = {}): Promise<ApiResult<SeoPages | null>> {
  const problem = !validIds(projectId) ? 'INVALID_PROJECT_ID' : rangeError(scope) ?? pageRequestError(input);
  if (problem) return Promise.resolve(invalid(problem));
  return callAudit('seo_pages', { p_project_id: projectId, ...scopeArgs(scope), p_filters: compactFilters(input.filters),
    p_sort: input.sort, ...pageArgs(input) }, pagesSchema, options);
}

export function getSeoPage(projectId: string, scope: SeoScope, pageKey: string, options: RpcOptions = {}): Promise<ApiResult<SeoPageDetail | null>> {
  const problem = !validIds(projectId) || !DIGEST.test(pageKey) ? 'INVALID_FILTER' : rangeError(scope);
  if (problem) return Promise.resolve(invalid(problem));
  const { p_search_type, ...dates } = scopeArgs(scope);
  return callAudit('seo_page', { p_project_id: projectId, p_search_type, p_page_key: pageKey, ...dates }, pageDetailSchema, options);
}

export type CandidateFilters = { q?: string; relevance?: string[]; intent?: string[] };

export function getSeoCandidates(projectId: string, input: { filters: CandidateFilters; sort: 'pages' | 'phrase' } & PageRequest,
  options: RpcOptions = {}): Promise<ApiResult<SeoCandidates | null>> {
  const problem = !validIds(projectId) ? 'INVALID_PROJECT_ID' : pageRequestError(input);
  if (problem) return Promise.resolve(invalid(problem));
  return callAudit('seo_candidates', { p_project_id: projectId, p_filters: compactFilters(input.filters), p_sort: input.sort,
    ...pageArgs(input) }, candidatesSchema, options);
}

/** Phrases built from the business context and compared with the audited pages. Suggestions, never measured queries. */
export function getSeoKeywordIdeas(projectId: string, options: RpcOptions = {}): Promise<ApiResult<SeoKeywordIdeas | null>> {
  if (!validIds(projectId)) return Promise.resolve(invalid('INVALID_PROJECT_ID'));
  return callAudit('seo_keyword_ideas', { p_project_id: projectId }, keywordIdeasSchema, options);
}

export type SavedFilters = { q?: string; tag?: string[]; source?: string[] };

export function getSeoSavedKeywords(projectId: string, scope: SeoScope, input: { filters: SavedFilters } & PageRequest,
  options: RpcOptions = {}): Promise<ApiResult<SeoSavedKeywords | null>> {
  const problem = !validIds(projectId) ? 'INVALID_PROJECT_ID' : rangeError(scope) ?? pageRequestError(input);
  if (problem) return Promise.resolve(invalid(problem));
  return callAudit('seo_saved_keywords_list', { p_project_id: projectId, ...scopeArgs(scope), p_filters: compactFilters(input.filters),
    ...pageArgs(input) }, savedKeywordsSchema, options);
}

export type RecommendationFilters = { type?: string[]; priority?: string[]; status?: 'open' | 'no_longer_detected'; source?: string[]; q?: string };

export function getSeoRecommendations(projectId: string, input: { filters: RecommendationFilters } & PageRequest,
  options: RpcOptions = {}): Promise<ApiResult<SeoRecommendationList | null>> {
  const problem = !validIds(projectId) ? 'INVALID_PROJECT_ID' : pageRequestError(input);
  if (problem) return Promise.resolve(invalid(problem));
  return callAudit('seo_recommendation_list', { p_project_id: projectId, p_filters: compactFilters(input.filters), ...pageArgs(input) },
    recommendationListSchema, options);
}

export async function getSeoRecommendation(projectId: string, id: string, options: RpcOptions = {}): Promise<ApiResult<SeoRecommendation | null>> {
  if (!validIds(projectId, id)) return invalid('INVALID_FILTER');
  const result = await callAudit('seo_recommendation', { p_project_id: projectId, p_recommendation_id: id }, recommendationDetailSchema, options);
  if (!result.ok) return result as ApiResult<SeoRecommendation | null>;
  return { ok: true, data: result.data?.recommendation ?? null };
}

export type ChangeInput = { dimension: 'query' | 'page'; kind: ChangeKind; minImpressions: number } & PageRequest;

/** Gains, losses, new and lost rows between the range and its comparison range (both required, equal length). */
export function getSeoChanges(projectId: string, scope: SeoScope, input: ChangeInput, options: RpcOptions = {}): Promise<ApiResult<SeoChanges | null>> {
  const problem = !validIds(projectId) ? 'INVALID_PROJECT_ID' : !scope.range.compareStart || !scope.range.compareEnd ? 'INVALID_RANGE'
    : rangeError(scope) ?? pageRequestError(input);
  if (problem) return Promise.resolve(invalid(problem));
  if (!Number.isInteger(input.minImpressions) || input.minImpressions < 0 || input.minImpressions > 100_000) {
    return Promise.resolve(invalid('INVALID_FILTER'));
  }
  return callAudit('seo_changes', { p_project_id: projectId, ...scopeArgs(scope), p_dimension: input.dimension, p_kind: input.kind,
    p_min_impressions: input.minImpressions, ...pageArgs(input) }, changesSchema, options);
}