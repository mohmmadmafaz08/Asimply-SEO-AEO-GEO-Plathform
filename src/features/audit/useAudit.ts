import { useEffect } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiResult } from '@/src/lib/types';
import type { AnalysisRunsSummary } from '@/src/lib/api/analysisApi';
import { getRun, getRunFindings, getRunHistory, getRunPages, type HistoryCursor } from '@/src/lib/api/auditApi';
import { queryKeys } from '@/src/lib/api/queryKeys';

function unwrap<T>(result: ApiResult<T>, fallback: string): T {
  if (!result.ok || result.data === null) throw new Error(result.error?.message ?? fallback);
  return result.data;
}

const FINISHED = new Set(['succeeded', 'failed']);

/** One run of the project, or null if it does not exist or is not accessible. */
export function useAuditRun(projectId: string, runId: string | null) {
  return useQuery({
    queryKey: queryKeys.auditRun(projectId, runId ?? 'none'),
    enabled: Boolean(runId),
    queryFn: async () => {
      const result = await getRun(projectId, runId ?? '');
      if (!result.ok) throw new Error(result.error?.message ?? 'Could not load the analysis run.');
      return result.data;
    },
    // A finished run never changes again; an unfinished one is re-read when shown.
    staleTime: (query) => (query.state.data && FINISHED.has(query.state.data.status) ? Infinity : 0),
  });
}

/** Results of a finished run are immutable, so they are cached for the session. */
export function useRunFindings(projectId: string, runId: string | null) {
  return useQuery({
    queryKey: queryKeys.runFindings(projectId, runId ?? 'none'),
    enabled: Boolean(runId),
    queryFn: async () => unwrap(await getRunFindings(projectId, runId ?? ''), 'Could not load findings.'),
    staleTime: Infinity,
    gcTime: 30 * 60 * 1000,
  });
}

export function useRunPages(projectId: string, runId: string | null) {
  return useQuery({
    queryKey: queryKeys.runPages(projectId, runId ?? 'none'),
    enabled: Boolean(runId),
    queryFn: async () => unwrap(await getRunPages(projectId, runId ?? ''), 'Could not load analysed pages.'),
    staleTime: Infinity,
    gcTime: 30 * 60 * 1000,
  });
}

export function useRunHistory(projectId: string) {
  return useInfiniteQuery({
    queryKey: queryKeys.runHistory(projectId),
    initialPageParam: null as HistoryCursor | null,
    queryFn: async ({ pageParam }) => unwrap(await getRunHistory(projectId, pageParam), 'Could not load analysis history.'),
    getNextPageParam: (last): HistoryCursor | null => {
      const final = last.runs[last.runs.length - 1];
      return last.hasMore && final ? { createdAt: final.createdAt, id: final.id } : null;
    },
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
