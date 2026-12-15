import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createTask } from '@/src/lib/api/aiApi';
import {
  addCompetitor, analyzeCompetitors, type ChangeFilters, type CompetitorDetails, getCompetitorChanges, getCompetitorContext, getCompetitorOverview, getCompetitorReport,
  getCompetitorSite, getCompetitorStatus, type OpportunityDecision, removeCompetitor, reviewChanges, saveCompetitorSchedule, saveOpportunityDecision, updateCompetitor,
} from '@/src/lib/api/competitorApi';
import type { CompetitorFrequency } from '@/src/lib/api/competitorSchemas';
import { queryKeys } from '@/src/lib/api/queryKeys';
import { getSavedKeywordIds } from '@/src/lib/api/seoConnectionApi';
import { AuditQueryError, unwrap } from '@/src/features/audit/useAudit';
import { isActive } from './format';

// Reads return stored results and never contact a competitor website. Keys sit under the SEO project key, so they are
// cleared with it when the signed-in user or the organization changes.

const POLL_MS = 4_000;

function useCompetitorQuery<T>(projectId: string, kind: string, input: object, load: (signal: AbortSignal) => Promise<T>, enabled = true) {
  return useQuery({ queryKey: queryKeys.seoData(projectId, `competitors-${kind}`, input), enabled, queryFn: ({ signal }) => load(signal) });
}

/** The list, schedule and recent analyses. Re-read every 4 s while an analysis runs; when it ends everything is re-read. */
export function useCompetitorOverview(projectId: string) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: queryKeys.seoData(projectId, 'competitors-overview', {}),
    queryFn: async ({ signal }) => {
      const data = unwrap(await getCompetitorOverview(projectId, { signal }), 'Could not load the competitors.');
      if (data === null) throw new AuditQueryError('PROJECT_NOT_FOUND', 'Competitors are not available for this project.');
      return data;
    },
    refetchInterval: (current) => (isActive(current.state.data?.runs[0]) ? POLL_MS : false),
  });
  const active = isActive(query.data?.runs[0]);
  const wasActive = useRef(false);
  useEffect(() => {
    if (wasActive.current && !active) void queryClient.invalidateQueries({ queryKey: queryKeys.seoProject(projectId) });
    wasActive.current = active;
  }, [active, projectId, queryClient]);
  return query;
}

export const useCompetitorStatus = (projectId: string) => useCompetitorQuery(projectId, 'status', {},
  async () => unwrap(await getCompetitorStatus(projectId), 'Could not check whether competitor analysis is available.'));
export const useCompetitorReport = (projectId: string) => useCompetitorQuery(projectId, 'report', {},
  async (signal) => unwrap(await getCompetitorReport(projectId, { signal }), 'Could not load the comparison.'));
export const useCompetitorSite = (projectId: string, id: string | null) => useCompetitorQuery(projectId, 'site', { id },
  async (signal) => unwrap(await getCompetitorSite(projectId, id ?? '', { signal }), 'Could not load the competitor.'), id !== null);
export const useCompetitorChanges = (projectId: string, filters: ChangeFilters) => useCompetitorQuery(projectId, 'changes', filters,
  async (signal) => unwrap(await getCompetitorChanges(projectId, filters, { signal }), 'Could not load the changes.'));
export const useCompetitorContext = (projectId: string, start: string, end: string) => useCompetitorQuery(projectId, 'context', { start, end },
  async (signal) => unwrap(await getCompetitorContext(projectId, start, end, { signal }), 'Could not load competitor changes.'));
/** Saved keywords by text, so a suggestion shows its current saved state rather than the one at analysis time. */
export const useSavedKeywordIds = (projectId: string) => useCompetitorQuery(projectId, 'saved-keywords', {},
  async () => unwrap(await getSavedKeywordIds(projectId), 'Could not load the saved keywords.'));

function useCompetitorMutation<TInput, TOutput>(projectId: string, run: (input: TInput) => Promise<TOutput>, alsoTasks = false) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () => {
      if (alsoTasks) void queryClient.invalidateQueries({ queryKey: queryKeys.aiTasks(projectId) });
      return queryClient.invalidateQueries({ queryKey: queryKeys.seoProject(projectId) });
    },
  });
}

export const useAddCompetitor = (projectId: string) => useCompetitorMutation(projectId,
  async (input: CompetitorDetails & { url: string }) => unwrap(await addCompetitor(projectId, input), 'Could not add the competitor.'));
export const useUpdateCompetitor = (projectId: string) => useCompetitorMutation(projectId,
  async (input: CompetitorDetails & { id: string }) => unwrap(await updateCompetitor(projectId, input.id, input), 'Could not save the competitor.'));
export const useRemoveCompetitor = (projectId: string) => useCompetitorMutation(projectId,
  async (id: string) => unwrap(await removeCompetitor(projectId, id), 'Could not remove the competitor.'));
export const useAnalyzeCompetitors = (projectId: string) => useCompetitorMutation(projectId,
  async (refresh: boolean) => unwrap(await analyzeCompetitors(projectId, refresh), 'Could not start the analysis.'));
export const useSaveSchedule = (projectId: string) => useCompetitorMutation(projectId,
  async (frequency: CompetitorFrequency) => unwrap(await saveCompetitorSchedule(projectId, frequency), 'Could not save the schedule.'));
export const useSaveOpportunity = (projectId: string) => useCompetitorMutation(projectId,
  async (input: OpportunityDecision) => unwrap(await saveOpportunityDecision(projectId, input), 'Could not save the decision.'));
export const useReviewChanges = (projectId: string) => useCompetitorMutation(projectId,
  async (input: { ids: string[] | null; reviewed: boolean }) => unwrap(await reviewChanges(projectId, input.ids, input.reviewed), 'Could not update the changes.'));
/** Adds an opportunity to the Action Plan (once). The task concerns the project's own website only. */
export const useCreateCompetitorTask = (projectId: string) => useCompetitorMutation(projectId,
  async (input: { key: string; actionType?: 'set_seo_title' | 'set_meta_description' }) =>
    unwrap(await createTask(projectId, { type: 'competitor', ...input }), 'Could not add the task.'), true);
