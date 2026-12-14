import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/src/lib/api/queryKeys';
import {
  askCopilot, createTask, dismissSuggestion, generate, getAiStatus, getConversation, getLatestGeneration, listConversations, listSuggestions,
  listTaskEvents, listTasks, saveBrief, saveSuggestion, type StoredKind, type TaskChanges, type TaskSource, type TaskTarget, transitionTask,
  updateSuggestion, updateTask,
} from '@/src/lib/api/aiApi';
import { unwrap } from '@/src/features/audit/useAudit';

// Reads never call the AI provider. Generation happens only in the mutations below, started by an explicit click.

export function useAiStatus(projectId: string) {
  return useQuery({ queryKey: queryKeys.aiStatus(projectId), queryFn: async () => unwrap(await getAiStatus(projectId), 'Could not load the AI status.'),
    staleTime: 60_000 });
}

export function useLatestGeneration<K extends StoredKind>(projectId: string, kind: K, pageKey: string | null = null, enabled = true) {
  return useQuery({
    queryKey: queryKeys.aiLatest(projectId, kind, pageKey),
    // optimize needs a page, event an alert and recovery an update (passed as the subject); the other kinds have none.
    enabled: enabled && ((kind !== 'optimize' && kind !== 'event' && kind !== 'recovery') || pageKey !== null),
    queryFn: async () => unwrap(await getLatestGeneration(projectId, kind, pageKey ?? undefined), 'Could not load the stored AI result.').generation,
  });
}

/** Generates on request; the stored result and the usage counters are re-read afterwards. */
export function useGenerate<K extends StoredKind>(projectId: string, kind: K, pageKey: string | null = null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => unwrap(await generate(projectId, kind, pageKey ?? undefined), 'The AI request failed.'),
    onSuccess: (data) => queryClient.setQueryData(queryKeys.aiLatest(projectId, kind, pageKey), { ...data.generation, stale: false }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.aiStatus(projectId) }),
  });
}

export function useConversations(projectId: string, enabled: boolean) {
  return useQuery({ queryKey: queryKeys.aiConversations(projectId), enabled,
    queryFn: async () => unwrap(await listConversations(projectId), 'Could not load conversations.').conversations });
}

export function useConversation(projectId: string, id: string | null) {
  return useQuery({ queryKey: queryKeys.aiConversation(projectId, id ?? ''), enabled: id !== null,
    queryFn: async () => unwrap(await getConversation(projectId, id ?? ''), 'Could not load the conversation.') });
}

export function useAskCopilot(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { question: string; conversationId: string | null }) =>
      unwrap(await askCopilot(projectId, input.question, input.conversationId), 'The Copilot could not answer.'),
    onSettled: (data) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.aiStatus(projectId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.aiConversations(projectId) });
      if (data) void queryClient.invalidateQueries({ queryKey: queryKeys.aiConversation(projectId, data.conversationId) });
    },
  });
}

export function useSavedSuggestions(projectId: string, pageKey: string | null = null) {
  return useQuery({ queryKey: queryKeys.aiSuggestions(projectId, pageKey),
    queryFn: async () => unwrap(await listSuggestions(projectId, pageKey ?? undefined), 'Could not load saved suggestions.').suggestions });
}

function useAiMutation<TInput, TOutput>(projectId: string, run: (input: TInput) => Promise<TOutput>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: [...queryKeys.ai(projectId), 'suggestions'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.aiTasks(projectId) });
      void queryClient.invalidateQueries({ queryKey: [...queryKeys.ai(projectId), 'task-events'] });
    },
  });
}

export const useSaveSuggestion = (projectId: string) => useAiMutation(projectId,
  async (input: { generationId: string; index: number; proposed?: string }) =>
    unwrap(await saveSuggestion(projectId, input.generationId, input.index, input.proposed), 'Could not save the suggestion.'));
export const useSaveBrief = (projectId: string) => useAiMutation(projectId,
  async (input: { generationId: string; index: number }) => unwrap(await saveBrief(projectId, input.generationId, input.index), 'Could not save the brief.'));
export const useUpdateSuggestion = (projectId: string) => useAiMutation(projectId,
  async (input: { id: string; proposed: string }) => unwrap(await updateSuggestion(projectId, input.id, input.proposed), 'Could not update the suggestion.'));
export const useDismissSuggestion = (projectId: string) => useAiMutation(projectId,
  async (id: string) => unwrap(await dismissSuggestion(projectId, id), 'Could not dismiss the suggestion.'));

export function useTasks(projectId: string) {
  return useQuery({ queryKey: queryKeys.aiTasks(projectId), queryFn: async () => unwrap(await listTasks(projectId), 'Could not load the Action Plan.').tasks });
}

export function useTaskEvents(projectId: string, taskId: string | null) {
  return useQuery({ queryKey: queryKeys.aiTaskEvents(projectId, taskId ?? ''), enabled: taskId !== null,
    queryFn: async () => unwrap(await listTaskEvents(projectId, taskId ?? ''), 'Could not load the task history.').events });
}

export const useCreateTask = (projectId: string) => useAiMutation(projectId,
  async (from: TaskSource) => unwrap(await createTask(projectId, from), 'Could not add the task.'));
export const useUpdateTask = (projectId: string) => useAiMutation(projectId,
  async (input: { id: string; changes: TaskChanges }) => unwrap(await updateTask(projectId, input.id, input.changes), 'Could not update the task.'));
export const useTransitionTask = (projectId: string) => useAiMutation(projectId,
  async (input: { id: string; to: TaskTarget }) => unwrap(await transitionTask(projectId, input.id, input.to), 'Could not change the task status.'));
