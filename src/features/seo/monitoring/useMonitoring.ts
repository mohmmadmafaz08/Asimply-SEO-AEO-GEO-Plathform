import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/src/lib/api/queryKeys';
import { createTask } from '@/src/lib/api/aiApi';
import {
  evaluateMonitoring, type EventFilters, getEvent, getEvents, getMonitored, getMonitoringStatus, monitorPage, saveMonitoringSettings,
  setEventStatus, stopMonitoringPage, updateKeywordMonitoring,
} from '@/src/lib/api/monitoringApi';
import type { EventStatus, Frequency } from '@/src/lib/api/monitoringSchemas';
import type { SeoRange } from '@/src/lib/api/seoApi';
import { AuditQueryError, unwrap } from '@/src/features/audit/useAudit';

// Monitoring reads never call Google or the AI provider. Keys sit under the SEO project key, so a synchronization,
// settings change or status change re-reads them.

const notFound = (what: string) => new AuditQueryError('PROJECT_NOT_FOUND', `${what} is not available for this project.`);

function required<T>(value: T | null, what: string): T {
  if (value === null) throw notFound(what);
  return value;
}

/** Status, freshness, schedule and the latest evaluation. Re-read every 10 s while a synchronization is queued or running. */
export function useMonitoringStatus(projectId: string) {
  return useQuery({
    queryKey: queryKeys.seoData(projectId, 'monitoring-status', {}),
    queryFn: async ({ signal }) => required(unwrap(await getMonitoringStatus(projectId, { signal }), 'Could not load the monitoring status.'), 'Monitoring'),
    refetchInterval: (query) => (['queued', 'running'].includes(query.state.data?.schedule.latest_run?.status ?? '') ? 10_000 : false),
  });
}

export function useEvents(projectId: string, input: { filters: EventFilters; cursor: string | null; limit?: number }) {
  return useQuery({
    queryKey: queryKeys.seoData(projectId, 'events', input),
    queryFn: async ({ signal }) => required(unwrap(await getEvents(projectId, input, { signal }), 'Could not load the alerts.'), 'Alerts'),
    placeholderData: (previous) => previous,
  });
}

export function useEvent(projectId: string, eventId: string | null) {
  return useQuery({
    queryKey: queryKeys.seoData(projectId, 'event', { eventId }),
    enabled: eventId !== null,
    queryFn: async ({ signal }) => unwrap(await getEvent(projectId, eventId ?? '', { signal }), 'Could not load the alert.'),
  });
}

export function useMonitored(projectId: string, range: SeoRange) {
  return useQuery({
    queryKey: queryKeys.seoData(projectId, 'monitored', range),
    queryFn: async ({ signal }) => required(unwrap(await getMonitored(projectId, range, { signal }), 'Could not load monitored keywords and pages.'),
      'Monitored keywords and pages'),
    placeholderData: (previous) => previous,
  });
}

function useMonitoringMutation<TInput, TOutput>(projectId: string, run: (input: TInput) => Promise<TOutput>, alsoTasks = false) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.seoProject(projectId) });
      if (alsoTasks) void queryClient.invalidateQueries({ queryKey: queryKeys.aiTasks(projectId) });
    },
  });
}

export const useSaveMonitoringSettings = (projectId: string) => useMonitoringMutation(projectId,
  async (input: { enabled: boolean; frequency: Frequency; thresholds: Record<string, number> }) =>
    unwrap(await saveMonitoringSettings(projectId, input), 'Could not save the monitoring settings.'));

export const useSetEventStatus = (projectId: string) => useMonitoringMutation(projectId,
  async (input: { eventId: string; status: EventStatus; note?: string }) =>
    unwrap(await setEventStatus(projectId, input.eventId, input.status, input.note), 'Could not change the alert status.'));

export const useEvaluateMonitoring = (projectId: string) => useMonitoringMutation(projectId,
  async () => unwrap(await evaluateMonitoring(projectId), 'Could not evaluate monitoring.'));

/** Creates (or finds) the investigation task of an alert; the alert's history and the Action Plan are re-read. */
export const useCreateEventTask = (projectId: string) => useMonitoringMutation(projectId,
  async (eventId: string) => unwrap(await createTask(projectId, { type: 'event', eventId }), 'Could not create the task.'), true);

export const useMonitorPage = (projectId: string, organizationId: string) => useMonitoringMutation(projectId,
  async (pageKey: string) => unwrap(await monitorPage(projectId, organizationId, pageKey), 'Could not add the page to monitoring.'));

export const useStopMonitoringPage = (projectId: string) => useMonitoringMutation(projectId,
  async (id: string) => unwrap(await stopMonitoringPage(id), 'Could not remove the page from monitoring.'));

export const useUpdateKeywordMonitoring = (projectId: string) => useMonitoringMutation(projectId,
  async (input: { id: string; topicGroup: string | null; targetPageKey: string | null }) =>
    unwrap(await updateKeywordMonitoring(input.id, input), 'Could not update the keyword.'));
