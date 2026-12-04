import { useQuery } from '@tanstack/react-query';
import { getLinkReferrers, getLinkTarget, getLinkTargets, type LinkTargetFilters } from '@/src/lib/api/auditComparisonApi';
import { queryKeys } from '@/src/lib/api/queryKeys';
import { RESULTS_GC_MS, snapshotStale, unwrap } from './useAudit';

// Internal link checks of one run (M4.7e): the target list, one target and the pages linking to it.

export type LinkTargetsInput = { filters: LinkTargetFilters; sort: 'url' | 'outcome'; cursor: string | null };

export function useLinkTargets(projectId: string, runId: string | null, input: LinkTargetsInput) {
  return useQuery({
    queryKey: queryKeys.auditLinkTargets(projectId, runId ?? 'none', input),
    enabled: Boolean(runId),
    queryFn: async ({ signal }) => unwrap(await getLinkTargets(projectId, runId ?? '', input, { signal }), 'Could not load the link checks.'),
    staleTime: snapshotStale,
    gcTime: RESULTS_GC_MS,
  });
}

/** One checked target, or null when it is not part of this run. */
export function useLinkTarget(projectId: string, runId: string | null, checkId: number | null) {
  return useQuery({
    queryKey: queryKeys.auditLinkTarget(projectId, runId ?? 'none', checkId ?? 0),
    enabled: Boolean(runId && checkId),
    queryFn: async ({ signal }) => unwrap(await getLinkTarget(projectId, runId ?? '', checkId ?? 0, { signal }), 'Could not load the link target.'),
    staleTime: Infinity,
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
