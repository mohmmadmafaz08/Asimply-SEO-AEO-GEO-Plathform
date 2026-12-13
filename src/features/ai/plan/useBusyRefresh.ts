import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/src/lib/api/queryKeys';

const INTERVAL_MS = 5_000;
/** At most 10 minutes of polling per busy period; after that the list is re-read on the next visit or action. */
const MAX_POLLS = 120;

/** While the server is applying, rolling back or reconciling a task, re-reads the tasks and their history. */
export function useBusyRefresh(projectId: string, busy: boolean) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!busy) return undefined;
    let polls = 0;
    const timer = window.setInterval(() => {
      polls += 1;
      if (polls > MAX_POLLS) {
        window.clearInterval(timer);
        return;
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.aiTasks(projectId) });
      void queryClient.invalidateQueries({ queryKey: [...queryKeys.ai(projectId), 'task-events'] });
    }, INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [busy, projectId, queryClient]);
}
