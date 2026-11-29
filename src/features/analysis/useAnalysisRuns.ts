import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getAnalysisRuns, startAnalysisRun } from '@/src/lib/api/analysisApi';
import { queryKeys } from '@/src/lib/api/queryKeys';

const ACTIVE_POLL_MS = 3_000;

/** Runs for a project, read from the database. Polls only while a run is active. */
export function useAnalysisRuns(projectId: string) {
  return useQuery({
    queryKey: queryKeys.analysisRuns(projectId),
    queryFn: async () => {
      const result = await getAnalysisRuns(projectId);
      if (!result.ok || !result.data) throw new Error(result.error?.message ?? 'Could not load analysis runs.');
      return result.data;
    },
    refetchInterval: (query) => (query.state.data?.active ? ACTIVE_POLL_MS : false),
    refetchOnWindowFocus: true,
  });
}

export function useStartAnalysis(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const result = await startAnalysisRun(projectId);
      if (!result.ok || !result.data) throw new Error(result.error?.message ?? 'Could not start the analysis.');
      return result.data;
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.analysisRuns(projectId) }),
  });
}
