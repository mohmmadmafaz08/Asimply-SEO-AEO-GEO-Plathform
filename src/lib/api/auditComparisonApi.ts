import type { ApiResult } from '@/src/lib/types';
import { apiErr, ok } from './client';
import {
  type Comparison, comparisonSchema, type ComparisonItem, type FindingCategory, type FindingSeverity, incompatibleSchema,
  type LinkTarget, linkTargetListSchema, type Paged,
} from './auditSchemas';
import { callAudit, compactFilters, type PageRequest, pageArgs, pageRequestError, paged, type RpcOptions, validIds } from './auditRpc';

// Link targets and run comparisons (M4.6 contracts; their screens come with M4.7).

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

export type ComparisonClass = ComparisonItem['class'];
export type ComparisonFilters = { class?: ComparisonClass[]; severity?: FindingSeverity[]; category?: FindingCategory[] };

/**
 * Findings of an older (base) and a newer run of the same project, classified as new, persistent, resolved,
 * not reassessed, not comparable new or rule changed. Resolved and new need evidence about the same subject
 * in the other run; the coverage and limitations are returned with the list.
 */
export type ComparisonResult = { kind: 'ok'; comparison: Comparison } | { kind: 'incompatible'; reason: string };

export async function getComparison(
  projectId: string, baseRunId: string, runId: string, request: PageRequest & { filters?: ComparisonFilters }, options: RpcOptions = {},
): Promise<ApiResult<ComparisonResult | null>> {
  if (!validIds(projectId, baseRunId, runId)) return ok(null);
  const problem = pageRequestError(request);
  if (problem) return apiErr(problem, 'The requested page of the comparison is invalid.', false);
  const result = await callAudit('audit_compare', {
    p_project_id: projectId, p_base_run_id: baseRunId, p_run_id: runId, p_filters: compactFilters(request.filters ?? {}), ...pageArgs(request),
  }, comparisonSchema.or(incompatibleSchema), options);
  if (!result.ok || !result.data) return result as ApiResult<ComparisonResult | null>;
  return ok(result.data.status === 'incompatible'
    ? { kind: 'incompatible', reason: result.data.reason }
    : { kind: 'ok', comparison: result.data });
}
