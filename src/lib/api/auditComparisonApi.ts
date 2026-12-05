import type { ApiResult } from '@/src/lib/types';
import { apiErr, ok } from './client';
import {
  type Comparison, comparisonSchema, type ComparisonItem, incompatibleSchema, type LinkingPage, linkingPageListSchema, type LinkTarget,
  linkTargetDetailSchema, linkTargetListSchema,
} from './auditLinkSchemas';
import type { FindingCategory, FindingSeverity, Paged } from './auditSchemas';
import { callAudit, compactFilters, type PageRequest, pageArgs, pageRequestError, paged, type RpcOptions, validIds } from './auditRpc';

// Link targets, linking pages and run comparisons (M4.6 / M4.7a contracts).

export type LinkTargetFilters = { q?: string; outcome?: string[] };

/** Link-checked internal targets of a run with their outcome and number of referring pages. */
export async function getLinkTargets(
  projectId: string, runId: string, request: PageRequest & { filters?: LinkTargetFilters; sort?: 'url' | 'outcome' }, options: RpcOptions = {},
): Promise<ApiResult<Paged<LinkTarget> | null>> {
  if (!validIds(projectId, runId)) return ok(null);
  const problem = pageRequestError(request);
  if (problem) return apiErr(problem, 'The requested page of link targets is invalid.', false);
  return paged(await callAudit('audit_link_targets', {
    p_project_id: projectId, p_run_id: runId, p_filters: compactFilters(request.filters ?? {}), p_sort: request.sort ?? 'url', ...pageArgs(request),
  }, linkTargetListSchema, options));
}

const validCheckId = (checkId: number) => Number.isSafeInteger(checkId) && checkId > 0;

/** One link-checked target of the run (masked URLs), or null when it is not part of this run or not accessible. */
export async function getLinkTarget(projectId: string, runId: string, checkId: number, options: RpcOptions = {}): Promise<ApiResult<LinkTarget | null>> {
  if (!validIds(projectId, runId) || !validCheckId(checkId)) return ok(null);
  const result = await callAudit('audit_link_target', { p_project_id: projectId, p_run_id: runId, p_check_id: checkId }, linkTargetDetailSchema, options);
  return result.ok ? ok(result.data ? result.data.target : null) : (result as ApiResult<LinkTarget | null>);
}

/** The fetched pages of a run that link to one checked target, with occurrences per page. */
export async function getLinkReferrers(
  projectId: string, runId: string, checkId: number, request: PageRequest, options: RpcOptions = {},
): Promise<ApiResult<Paged<LinkingPage> | null>> {
  if (!validIds(projectId, runId) || !validCheckId(checkId)) return ok(null);
  const problem = pageRequestError(request);
  if (problem) return apiErr(problem, 'The requested page of referring pages is invalid.', false);
  return paged(await callAudit('audit_link_referrers', {
    p_project_id: projectId, p_run_id: runId, p_check_id: checkId, ...pageArgs(request),
  }, linkingPageListSchema, options));
}

/** The other fetched pages of a run linking to a page internally; the total equals the page's inlink count. */
export async function getPageInlinks(
  projectId: string, runId: string, pageId: string, request: PageRequest, options: RpcOptions = {},
): Promise<ApiResult<Paged<LinkingPage> | null>> {
  if (!validIds(projectId, runId, pageId)) return ok(null);
  const problem = pageRequestError(request);
  if (problem) return apiErr(problem, 'The requested page of linking pages is invalid.', false);
  return paged(await callAudit('audit_page_inlinks', {
    p_project_id: projectId, p_run_id: runId, p_page_id: pageId, ...pageArgs(request),
  }, linkingPageListSchema, options));
}

export type ComparisonClass = ComparisonItem['class'];
export type ComparisonSource = 'website' | 'limitations';
export type ComparisonSort = 'class' | 'severity' | 'title';
export type ComparisonFilters = {
  class?: ComparisonClass[]; severity?: FindingSeverity[]; category?: FindingCategory[]; q?: string; source?: ComparisonSource;
  /** Exact compared findings (64-character hex digests), e.g. the item a shared detail link names. */
  fingerprint?: string[];
};

/**
 * Findings of an older (base) and a newer run of the same project, in seven classes: new, not comparable new,
 * persistent, rule changed, resolved, superseded, not reassessed. Resolved and new need evidence about the same subject
 * in the other run; the coverage and limitations are returned with the list.
 */
export type ComparisonResult = { kind: 'ok'; comparison: Comparison } | { kind: 'incompatible'; reason: string };

export async function getComparison(
  projectId: string, baseRunId: string, runId: string, request: PageRequest & { filters?: ComparisonFilters; sort?: ComparisonSort },
  options: RpcOptions = {},
): Promise<ApiResult<ComparisonResult | null>> {
  if (!validIds(projectId, baseRunId, runId)) return ok(null);
  const problem = pageRequestError(request);
  if (problem) return apiErr(problem, 'The requested page of the comparison is invalid.', false);
  const result = await callAudit('audit_compare', {
    p_project_id: projectId, p_base_run_id: baseRunId, p_run_id: runId, p_filters: compactFilters(request.filters ?? {}),
    p_sort: request.sort ?? 'class', ...pageArgs(request),
  }, comparisonSchema.or(incompatibleSchema), options);
  if (!result.ok || !result.data) return result as ApiResult<ComparisonResult | null>;
  return ok(result.data.status === 'incompatible'
    ? { kind: 'incompatible', reason: result.data.reason }
    : { kind: 'ok', comparison: result.data });
}
