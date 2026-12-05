import { useQuery } from '@tanstack/react-query';
import { type ComparisonFilters, type ComparisonSort, getComparison } from '@/src/lib/api/auditComparisonApi';
import { queryKeys } from '@/src/lib/api/queryKeys';
import { RESULTS_GC_MS, unwrap } from './useAudit';

// Historical comparison of two finished runs (M4.8). Both runs have succeeded, so a result does not change while the
// comparison engine stays the same; it is still re-read after COMPARISON_STALE_MS, and the key carries the engine
// contract, so a future engine (a new migration bumps COMPARISON_ENGINE) never shows an old classification. The cache
// lives in memory only: a new application version starts empty, and signing out or switching user or organization
// clears every 'audit' key (src/lib/session.tsx). Each pair of runs is its own key, so changing either run never shows
// the previous pair's rows.

export const COMPARISON_ENGINE = 'compare-v2';
export const COMPARISON_STALE_MS = 15 * 60 * 1000;
export const COMPARISON_PAGE_SIZE = 25;

export type ComparisonInput = { filters: ComparisonFilters; sort: ComparisonSort; cursor: string | null };

type ComparisonKey = ReturnType<typeof queryKeys.auditComparison>;

/**
 * While a new filter or page of the SAME pair loads, the previous result stays on screen (marked as updating by the
 * caller); a result of another pair, project or engine is never used as a placeholder.
 */
export function samePair(previous: readonly unknown[] | undefined, next: ComparisonKey): boolean {
  return Boolean(previous) && [1, 3, 4, 5].every((index) => previous?.[index] === next[index]);
}

export function useComparison(projectId: string, baseRunId: string | null, runId: string | null, input: ComparisonInput) {
  const queryKey = queryKeys.auditComparison(projectId, COMPARISON_ENGINE, baseRunId ?? 'none', runId ?? 'none', input);
  return useQuery({
    queryKey,
    enabled: Boolean(baseRunId && runId),
    queryFn: async ({ signal }) => unwrap(await getComparison(projectId, baseRunId ?? '', runId ?? '',
      { ...input, limit: COMPARISON_PAGE_SIZE }, { signal }), 'Could not compare these analyses.'),
    placeholderData: (previous, previousQuery) => (samePair(previousQuery?.queryKey, queryKey) ? previous : undefined),
    staleTime: COMPARISON_STALE_MS,
    gcTime: RESULTS_GC_MS,
    retry: false,
  });
}
