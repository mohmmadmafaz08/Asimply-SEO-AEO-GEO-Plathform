import type { SupabaseClient } from '@supabase/supabase-js';
import type { ApiResult } from '@/src/lib/types';
import { getSupabaseClient } from '@/src/lib/supabase/client';
import { apiErr, ok } from './client';
import { type AnalysisRun, mapRun, RUN_COLUMNS, runRowSchema } from './analysisApi';
import {
  type AffectedPage, affectedPageListSchema, type EvidenceLevel, type AuditFacets, type AuditFinding, type AuditFindingDetail, type AuditHistoryItem,
  type AuditOverview, type AuditPageDetail, type AuditPageItem, facetsSchema, findingDetailSchema, findingListSchema,
  type FindingAttribution, type FindingCategory, type FindingSeverity, historyListSchema, overviewSchema, pageDetailSchema,
  pageListSchema, type Paged,
} from './auditSchemas';
import { callAudit, compactFilters, type PageRequest, pageArgs, pageRequestError, paged, type RpcOptions, validIds } from './auditRpc';

// Server-side audit queries (M4.6). Filtering, sorting, counting and pagination happen in the database
// (public.audit_* RPCs, row-level security applies); the browser receives one bounded page at a time.

export type FindingFilters = {
  severity?: FindingSeverity[];
  category?: FindingCategory[];
  attribution?: FindingAttribution[];
  origin?: 'page_rule' | 'site_rule';
  scope?: 'page' | 'site';
  page_id?: string;
  affects_page_id?: string;
  rule?: string[];
  /** Server-derived evidence levels (audit_internal.rule_levels); applied to the whole result, like every filter. */
  evidence?: EvidenceLevel[];
  q?: string;
};
export type FindingSort = 'severity' | 'title';

export type PageFilters = {
  q?: string;
  status_class?: ('2xx' | '3xx' | '4xx' | '5xx' | 'failed' | 'unknown')[];
  fetch_status?: ('fetched' | 'failed')[];
  indexability?: ('indexable' | 'non_indexable' | 'unknown' | 'not_collected')[];
  in_sitemap?: boolean;
  has_findings?: boolean;
};
export type PageSort = 'url' | 'http_status' | 'findings' | 'words';

const invalid = <T>(code: string, message: string): ApiResult<T> => apiErr(code, message, false);

/** One run of this project. Returns null for a run of another project (or tenant, via RLS). */
export async function getRun(projectId: string, runId: string, client: SupabaseClient = getSupabaseClient()): Promise<ApiResult<AnalysisRun | null>> {
  if (!validIds(projectId, runId)) return ok(null);
  try {
    const { data, error } = await client.from('analysis_runs').select(RUN_COLUMNS).eq('id', runId).eq('project_id', projectId).maybeSingle();
    if (error) return apiErr('ANALYSIS_RUN_LOAD_FAILED', error.message);
    if (!data) return ok(null);
    const parsed = runRowSchema.safeParse(data);
    if (!parsed.success) return apiErr('INVALID_ANALYSIS_DATA', 'Supabase returned invalid analysis data.', false);
    return ok(mapRun(parsed.data));
  } catch (error) {
    return apiErr('ANALYSIS_RUN_LOAD_FAILED', error instanceof Error ? error.message : 'The request could not be completed.');
  }
}

/** Counts, coverage and limitations of one run, computed from its stored rows. */
export async function getAuditOverview(projectId: string, runId: string, options: RpcOptions = {}): Promise<ApiResult<AuditOverview | null>> {
  if (!validIds(projectId, runId)) return ok(null);
  return callAudit('audit_run_overview', { p_project_id: projectId, p_run_id: runId }, overviewSchema, options);
}

/** Exact counts of the findings matching the filters, by severity, category, attribution, origin and rule. */
export async function getFindingFacets(
  projectId: string, runId: string, filters: FindingFilters, options: RpcOptions = {},
): Promise<ApiResult<AuditFacets | null>> {
  if (!validIds(projectId, runId)) return ok(null);
  return callAudit('audit_finding_facets', { p_project_id: projectId, p_run_id: runId, p_filters: compactFilters(filters) }, facetsSchema, options);
}

/** One page of findings (page and site findings), without evidence. */
export async function getFindings(
  projectId: string, runId: string, request: PageRequest & { filters?: FindingFilters; sort?: FindingSort }, options: RpcOptions = {},
): Promise<ApiResult<Paged<AuditFinding> | null>> {
  if (!validIds(projectId, runId)) return ok(null);
  const problem = pageRequestError(request);
  if (problem) return invalid(problem, 'The requested page of findings is invalid.');
  return paged(await callAudit('audit_findings', {
    p_project_id: projectId, p_run_id: runId, p_filters: compactFilters(request.filters ?? {}), p_sort: request.sort ?? 'severity',
    ...pageArgs(request),
  }, findingListSchema, options));
}

/** One finding with its bounded, masked evidence (URLs: every query value, fragments, token-like path segments). */
export async function getFinding(projectId: string, runId: string, findingId: string, options: RpcOptions = {}): Promise<ApiResult<AuditFindingDetail | null>> {
  if (!validIds(projectId, runId, findingId)) return ok(null);
  const result = await callAudit('audit_finding', { p_project_id: projectId, p_run_id: runId, p_finding_id: findingId }, findingDetailSchema, options);
  return result.ok ? ok(result.data?.finding ?? null) : (result as ApiResult<AuditFindingDetail | null>);
}

/** Affected (or referring) pages of one finding, one page at a time. */
export async function getFindingPages(
  projectId: string, runId: string, findingId: string, request: PageRequest, options: RpcOptions = {},
): Promise<ApiResult<Paged<AffectedPage> | null>> {
  if (!validIds(projectId, runId, findingId)) return ok(null);
  const problem = pageRequestError(request);
  if (problem) return invalid(problem, 'The requested page of affected pages is invalid.');
  return paged(await callAudit('audit_finding_pages', {
    p_project_id: projectId, p_run_id: runId, p_finding_id: findingId, p_filters: {}, ...pageArgs(request),
  }, affectedPageListSchema, options));
}

/** One page of analysed pages with their website finding counts. */
export async function getPages(
  projectId: string, runId: string, request: PageRequest & { filters?: PageFilters; sort?: PageSort }, options: RpcOptions = {},
): Promise<ApiResult<Paged<AuditPageItem> | null>> {
  if (!validIds(projectId, runId)) return ok(null);
  const problem = pageRequestError(request);
  if (problem) return invalid(problem, 'The requested page of pages is invalid.');
  return paged(await callAudit('audit_pages', {
    p_project_id: projectId, p_run_id: runId, p_filters: compactFilters(request.filters ?? {}), p_sort: request.sort ?? 'url',
    ...pageArgs(request),
  }, pageListSchema, options));
}

/** One page's stored observations. Its findings are read with getFindings (page_id / affects_page_id). */
export async function getPage(projectId: string, runId: string, pageId: string, options: RpcOptions = {}): Promise<ApiResult<AuditPageDetail | null>> {
  if (!validIds(projectId, runId, pageId)) return ok(null);
  const result = await callAudit('audit_page', { p_project_id: projectId, p_run_id: runId, p_page_id: pageId }, pageDetailSchema, options);
  return result.ok ? ok(result.data?.page ?? null) : (result as ApiResult<AuditPageDetail | null>);
}

/** Runs of a project, newest first, one page at a time. */
export async function getHistory(projectId: string, request: PageRequest, options: RpcOptions = {}): Promise<ApiResult<Paged<AuditHistoryItem> | null>> {
  if (!validIds(projectId)) return invalid('INVALID_PROJECT_ID', 'The project ID is invalid.');
  const problem = pageRequestError(request);
  if (problem) return invalid(problem, 'The requested page of history is invalid.');
  return paged(await callAudit('audit_history', { p_project_id: projectId, p_filters: {}, ...pageArgs(request) }, historyListSchema, options));
}
