import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/src/lib/api/queryKeys';
import { createTask } from '@/src/lib/api/aiApi';
import { assessUpdates, getSearchUpdate, getSearchUpdates, type RecoveryDecisionInput, saveRecoveryDecision } from '@/src/lib/api/updatesApi';
import { AuditQueryError, unwrap } from '@/src/features/audit/useAudit';

// Algorithm update reads never call Google or the AI provider. Keys sit under the SEO project key, so a synchronization
// (which re-assesses the updates) re-reads them.

export function useSearchUpdates(projectId: string) {
  return useQuery({
    queryKey: queryKeys.seoData(projectId, 'updates', {}),
    queryFn: async ({ signal }) => {
      const data = unwrap(await getSearchUpdates(projectId, { signal }), 'Could not load the algorithm updates.');
      if (data === null) throw new AuditQueryError('PROJECT_NOT_FOUND', 'Algorithm updates are not available for this project.');
      return data;
    },
  });
}

export function useSearchUpdate(projectId: string, updateId: string | null) {
  return useQuery({
    queryKey: queryKeys.seoData(projectId, 'update', { updateId }),
    enabled: updateId !== null,
    queryFn: async ({ signal }) => unwrap(await getSearchUpdate(projectId, updateId ?? '', { signal }), 'Could not load the update.'),
  });
}

function useUpdatesMutation<TInput, TOutput>(projectId: string, run: (input: TInput) => Promise<TOutput>, alsoTasks = false) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.seoProject(projectId) });
      if (alsoTasks) void queryClient.invalidateQueries({ queryKey: queryKeys.aiTasks(projectId) });
    },
  });
}

export const useAssessUpdates = (projectId: string) => useUpdatesMutation(projectId,
  async () => unwrap(await assessUpdates(projectId), 'Could not assess the updates.'));

export const useSaveRecoveryDecision = (projectId: string) => useUpdatesMutation(projectId,
  async (input: RecoveryDecisionInput) => unwrap(await saveRecoveryDecision(projectId, input), 'Could not save the decision.'));

/** Adds a recovery recommendation to the Action Plan (once); executable only for a title or meta item, still behind approval. */
export const useCreateRecoveryTask = (projectId: string) => useUpdatesMutation(projectId,
  async (input: { updateId: string; key: string; actionType?: 'set_seo_title' | 'set_meta_description' }) =>
    unwrap(await createTask(projectId, { type: 'recovery', ...input }), 'Could not add the task.'), true);
