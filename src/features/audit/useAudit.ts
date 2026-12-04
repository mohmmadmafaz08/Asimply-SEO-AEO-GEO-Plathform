import { useEffect } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiResult } from '@/src/lib/types';
import type { AnalysisRunsSummary } from '@/src/lib/api/analysisApi';
import {
  type FindingFilters, type FindingSort, getAuditOverview, getFinding, getFindingFacets, getFindingPages, getFindings, getHistory, getPage, getPages,
  getRun, type PageFilters, type PageSort,
} from '@/src/lib/api/auditApi';
import { getLinkReferrers, getPageInlinks } from '@/src/lib/api/auditComparisonApi';
import type { Snapshot } from '@/src/lib/api/auditSchemas';
import { queryKeys } from '@/src/lib/api/queryKeys';

/** An audit request that failed; code is the server's (e.g. INVALID_CURSOR) or the client's. */
export class AuditQueryError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

function unwrap<T>(result: ApiResult<T>, fallback: string): T {
  if (!result.ok) throw new AuditQueryError(result.error?.code ?? 'AUDIT_QUERY_FAILED', result.error?.message ?? fallback);
  return result.data as T;
}

export const errorMessage = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

const FINISHED = new Set(['succeeded', 'failed']);
// Results of a finished run never change; a live snapshot (active run) is always re-read.
const RESULTS_GC_MS = 10 * 60 * 1000;
const snapshotStale = (query: { state: { data?: { snapshot: Snapshot } | null } }) => (query.state.data?.snapshot === 'live' ? 0 : Infinity);

/** One run of the project, or null if it does not exist or is not accessible. */
export function useAuditRun(projectId: string, runId: string | null) {
  return useQuery({
    queryKey: queryKeys.auditRun(projectId, runId ?? 'none'),
    enabled: Boolean(runId),
    queryFn: async () => unwrap(await getRun(projectId, runId ?? ''), 'Could not load the analysis run.'),
    staleTime: (query) => (query.state.data && FINISHED.has(query.state.data.status) ? Infinity : 0),
  });
}

export function useAuditOverview(projectId: string, runId: string | null) {
  return useQuery({
    queryKey: queryKeys.auditOverview(projectId, runId ?? 'none'),
    enabled: Boolean(runId),
    queryFn: async ({ signal }) => unwrap(await getAuditOverview(projectId, runId ?? '', { signal }), 'Could not load the audit overview.'),
    staleTime: snapshotStale,
    gcTime: RESULTS_GC_MS,
  });
}

export type FindingsInput = { filters: FindingFilters; sort: FindingSort; cursor: string | null; limit?: number };

export function useFindings(projectId: string, runId: string | null, input: FindingsInput) {
  return useQuery({
    queryKey: queryKeys.auditFindings(projectId, runId ?? 'none', input),
    enabled: Boolean(runId),
    queryFn: async ({ signal }) => unwrap(await getFindings(projectId, runId ?? '', input, { signal }), 'Could not load findings.'),
    staleTime: snapshotStale,
    gcTime: RESULTS_GC_MS,
  });
}

/** Exact counts for the filter rail: each dimension counted under the other filters (disjunctive), total under all. */
export function useFindingFacets(projectId: string, runId: string | null, filters: FindingFilters) {
  return useQuery({
    queryKey: queryKeys.auditFacets(projectId, runId ?? 'none', filters),
    enabled: Boolean(runId),
    queryFn: async ({ signal }) => {
      const facets = unwrap(await getFindingFacets(projectId, runId ?? '', filters, { signal }), 'Could not load the filter counts.');
      if (!facets) throw new AuditQueryError('RUN_NOT_FOUND', 'This analysis run is not available.');
      return facets;
    },
    staleTime: snapshotStale,
    gcTime: RESULTS_GC_MS,
  });
}

export function useFinding(projectId: string, runId: string | null, findingId: string | null) {
  return useQuery({
    queryKey: queryKeys.auditFinding(projectId, runId ?? 'none', findingId ?? 'none'),
    enabled: Boolean(runId && findingId),
    queryFn: async ({ signal }) => unwrap(await getFinding(projectId, runId ?? '', findingId ?? '', { signal }), 'Could not load the finding.'),
    staleTime: Infinity,
    gcTime: RESULTS_GC_MS,
  });
}

export function useFindingPages(projectId: string, runId: string | null, findingId: string | null, cursor: string | null) {
  return useQuery({
    queryKey: queryKeys.auditFindingPages(projectId, runId ?? 'none', findingId ?? 'none', cursor),
    enabled: Boolean(runId && findingId),
    queryFn: async ({ signal }) =>
      unwrap(await getFindingPages(projectId, runId ?? '', findingId ?? '', { cursor }, { signal }), 'Could not load the affected pages.'),
    staleTime: snapshotStale,
    gcTime: RESULTS_GC_MS,
  });
}

export type PagesInput = { filters: PageFilters; sort: PageSort; cursor: string | null };

export function usePages(projectId: string, runId: string | null, input: PagesInput) {
  return useQuery({
    queryKey: queryKeys.auditPages(projectId, runId ?? 'none', input),
    enabled: Boolean(runId),
    queryFn: async ({ signal }) => unwrap(await getPages(projectId, runId ?? '', input, { signal }), 'Could not load analysed pages.'),
    staleTime: snapshotStale,
    gcTime: RESULTS_GC_MS,
  });
}

export function usePage(projectId: string, runId: string | null, pageId: string | null) {
  return useQuery({
    queryKey: queryKeys.auditPage(projectId, runId ?? 'none', pageId ?? 'none'),
    enabled: Boolean(runId && pageId),
    queryFn: async ({ signal }) => unwrap(await getPage(projectId, runId ?? '', pageId ?? '', { signal }), 'Could not load the page.'),
    staleTime: Infinity,
    gcTime: RESULTS_GC_MS,
  });
}

/** The other pages of the run linking to a page (one cursor page). */
export function usePageInlinks(projectId: string, runId: string | null, pageId: string | null, cursor: string | null) {
  return useQuery({
    queryKey: queryKeys.auditPageInlinks(projectId, runId ?? 'none', pageId ?? 'none', cursor),
    enabled: Boolean(runId && pageId),
    queryFn: async ({ signal }) =>
      unwrap(await getPageInlinks(projectId, runId ?? '', pageId ?? '', { cursor }, { signal }), 'Could not load the linking pages.'),
    staleTime: snapshotStale,
    gcTime: RESULTS_GC_MS,
  });
}

/** The pages of the run linking to one checked target (one cursor page). */
export function useLinkReferrers(projectId: string, runId: string | null, checkId: number | null, cursor: string | null) {
  return useQuery({
    queryKey: queryKeys.auditLinkReferrers(projectId, runId ?? 'none', checkId ?? 0, cursor),
    enabled: Boolean(runId && checkId),
    queryFn: async ({ signal }) =>
      unwrap(await getLinkReferrers(projectId, runId ?? '', checkId ?? 0, { cursor }, { signal }), 'Could not load the referring pages.'),
    staleTime: snapshotStale,
    gcTime: RESULTS_GC_MS,
  });
}

export const HISTORY_PAGE_SIZE = 20;

export function useRunHistory(projectId: string) {
  return useInfiniteQuery({
    queryKey: queryKeys.runHistory(projectId),
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }) => {
      const page = unwrap(await getHistory(projectId, { cursor: pageParam, limit: HISTORY_PAGE_SIZE }, { signal }), 'Could not load analysis history.');
      if (!page) throw new AuditQueryError('PROJECT_NOT_FOUND', 'This project is not available.');
      return page;
    },
    getNextPageParam: (last) => (last.hasMore ? last.nextCursor : null),
    staleTime: 0,
  });
}

/**
 * Re-reads history whenever the active or latest finished run changes, so a run that
 * starts, succeeds or fails elsewhere shows up without a manual refresh.
 */
export function useRefreshHistoryOnRunChange(projectId: string, summary: AnalysisRunsSummary | undefined) {
  const queryClient = useQueryClient();
  const signature = summary
    ? `${summary.active?.id ?? ''}:${summary.active?.stage ?? ''}:${summary.latestSucceeded?.id ?? ''}:${summary.latestFailed?.id ?? ''}`
    : null;
  useEffect(() => {
    if (signature !== null) void queryClient.invalidateQueries({ queryKey: queryKeys.runHistory(projectId) });
  }, [projectId, queryClient, signature]);
}
