import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ComparisonResult, getComparison } from '@/src/lib/api/auditComparisonApi';
import type { ComparisonItem } from '@/src/lib/api/auditLinkSchemas';
import { queryKeys } from '@/src/lib/api/queryKeys';
import { RESULTS_GC_MS, unwrap } from './useAudit';
import { COMPARISON_ENGINE, COMPARISON_STALE_MS } from './useComparison';

/** A compared finding already loaded by a list page of the same pair (no second request for an open row). */
function cachedItem(results: [readonly unknown[], ComparisonResult | null | undefined][], fingerprint: string): ComparisonItem | null {
  for (const [, result] of results) {
    const item = result?.kind === 'ok' ? result.comparison.items.find((row) => row.fingerprint === fingerprint) : undefined;
    if (item) return item;
  }
  return null;
}

/**
 * One compared finding of the pair, by fingerprint (the item a detail link names). It is taken from a loaded list page
 * when there is one; otherwise one comparison request filtered to that fingerprint finds it on any page. null: the pair
 * has no such finding (or it is not accessible).
 */
export function useComparisonItem(projectId: string, baseId: string, currentId: string, fingerprint: string | null) {
  const queryClient = useQueryClient();
  const loaded = fingerprint
    ? cachedItem(queryClient.getQueriesData<ComparisonResult | null>({
      queryKey: ['audit', projectId, 'compare', COMPARISON_ENGINE, baseId, currentId] }), fingerprint)
    : null;
  const input = { filters: { fingerprint: fingerprint ? [fingerprint] : [] }, sort: 'class' as const, cursor: null };
  const lookup = useQuery({
    queryKey: queryKeys.auditComparison(projectId, COMPARISON_ENGINE, baseId, currentId, input),
    enabled: Boolean(fingerprint) && !loaded,
    queryFn: async ({ signal }) => unwrap(await getComparison(projectId, baseId, currentId, { ...input, limit: 1 }, { signal }),
      'Could not load this compared finding.'),
    staleTime: COMPARISON_STALE_MS,
    gcTime: RESULTS_GC_MS,
    retry: false,
  });
  if (loaded) return { item: loaded, isPending: false, isError: false, error: null, refetch: lookup.refetch };
  const found = lookup.data?.kind === 'ok' ? lookup.data.comparison.items[0] ?? null : null;
  return { item: found, isPending: lookup.isPending && Boolean(fingerprint), isError: lookup.isError, error: lookup.error, refetch: lookup.refetch };
}
