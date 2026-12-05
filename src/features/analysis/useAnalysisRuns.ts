import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type AnalysisRun, type AnalysisRunsSummary, getAnalysisRuns, startAnalysisRun } from '@/src/lib/api/analysisApi';
import { queryKeys } from '@/src/lib/api/queryKeys';

const ACTIVE_POLL_MS = 3_000;

/** Poll only while a run is queued or running; stop once the persisted run has finished. */
export function pollInterval(summary: AnalysisRunsSummary | undefined): number | false {
  return summary?.active ? ACTIVE_POLL_MS : false;
}

/** Runs for a project, always read from the database (never trusted from an old cache). */
export function useAnalysisRuns(projectId: string) {
  return useQuery({
    queryKey: queryKeys.analysisRuns(projectId),
    queryFn: async () => {
      const result = await getAnalysisRuns(projectId);
      if (!result.ok || !result.data) throw new Error(result.error?.message ?? 'Could not load analysis runs.');
      return result.data;
    },
    // Runs change in the background, so cached data is never considered fresh: returning
    // to Overview always re-reads the persisted state instead of showing an old stage.
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    refetchInterval: (query) => pollInterval(query.state.data),
    // Keep polling in a background tab so a run that finishes there is picked up.
    refetchIntervalInBackground: true,
  });
}

export function useStartAnalysis(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (scope: AnalysisRun['scope']) => {
      const result = await startAnalysisRun(projectId, scope);
      if (!result.ok || !result.data) throw new Error(result.error?.message ?? 'Could not start the analysis.');
      return result.data;
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.analysisRuns(projectId) }),
  });
}
