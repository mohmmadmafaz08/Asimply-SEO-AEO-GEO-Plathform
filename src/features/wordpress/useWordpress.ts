import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SeoTask } from '@/src/lib/api/aiSchemas';
import { queryKeys } from '@/src/lib/api/queryKeys';
import {
  connectWordpress, disconnectWordpress, getTaskPreview, getWordpressStatus, proposeTaskValue, runTaskCommand, type TaskCommand, testWordpress,
} from '@/src/lib/api/wordpressApi';
import { unwrap } from '@/src/features/audit/useAudit';

// Reads never write to WordPress. task_preview reads one field through the connector, only when a task panel asks.

export const wordpressKeys = {
  all: (projectId: string) => ['wordpress', projectId] as const,
  status: (projectId: string) => ['wordpress', projectId, 'status'] as const,
  preview: (projectId: string, taskId: string, revision: number) => ['wordpress', projectId, 'preview', taskId, revision] as const,
};

export function useWordpressStatus(projectId: string, enabled = true) {
  return useQuery({ queryKey: wordpressKeys.status(projectId), enabled, staleTime: 30_000,
    queryFn: async () => unwrap(await getWordpressStatus(projectId), 'Could not load the WordPress connection.') });
}

function useConnectionMutation<TInput, TOutput>(projectId: string, run: (input: TInput) => Promise<TOutput>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: run, onSettled: () => queryClient.invalidateQueries({ queryKey: wordpressKeys.all(projectId) }) });
}

export const useConnectWordpress = (projectId: string) => useConnectionMutation(projectId,
  async (input: { username: string; applicationPassword: string }) =>
    unwrap(await connectWordpress(projectId, input.username, input.applicationPassword), 'Could not connect WordPress.'));
export const useTestWordpress = (projectId: string) => useConnectionMutation(projectId,
  async () => unwrap(await testWordpress(projectId), 'Could not test the WordPress connection.'));
export const useDisconnectWordpress = (projectId: string) => useConnectionMutation(projectId,
  async () => unwrap(await disconnectWordpress(projectId), 'Could not disconnect WordPress.'));

/** The live value of the task's field in WordPress, re-read for each revision; not re-read on window focus. */
export function useTaskPreview(projectId: string, taskId: string, revision: number, enabled: boolean) {
  return useQuery({ queryKey: wordpressKeys.preview(projectId, taskId, revision), enabled, staleTime: 60_000, refetchOnWindowFocus: false, retry: false,
    queryFn: async () => unwrap(await getTaskPreview(projectId, taskId), 'Could not read the current value from WordPress.') });
}

/** Puts the server's copy of the task in the list at once, then re-reads the list, its history, previews and limits. */
function useTaskMutation<TInput, TOutput extends { task: SeoTask }>(projectId: string, run: (input: TInput) => Promise<TOutput>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: ({ task }) => queryClient.setQueryData<SeoTask[]>(queryKeys.aiTasks(projectId), (tasks) => tasks?.map((item) => (item.id === task.id ? task : item))),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.aiTasks(projectId) });
      void queryClient.invalidateQueries({ queryKey: [...queryKeys.ai(projectId), 'task-events'] });
      void queryClient.invalidateQueries({ queryKey: wordpressKeys.all(projectId) });
    },
  });
}

export const useProposeValue = (projectId: string) => useTaskMutation(projectId,
  async (input: { taskId: string; proposed: string }) => unwrap(await proposeTaskValue(projectId, input.taskId, input.proposed), 'Could not save the proposed value.'));

export const useTaskCommand = (projectId: string) => useTaskMutation(projectId,
  async (input: { taskId: string; command: TaskCommand; revision?: number }) =>
    unwrap(await runTaskCommand(projectId, input.taskId, input.command, input.revision), 'The task could not be changed.'));
