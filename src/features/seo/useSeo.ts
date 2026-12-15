import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/src/lib/api/queryKeys';
import {
  type CandidateFilters, type ChangeInput, getSeoCandidates, getSeoChanges, getSeoKeywordIdeas, getSeoPage, getSeoPages, getSeoPerformance, getSeoQuery, getSeoRecommendation,
  getSeoRecommendations, getSeoRows, getSeoSavedKeywords, getSeoStatus, type RecommendationFilters, type RowDimension, type RowFilters,
  type RowSort, type SavedFilters, type SeoPageFilters, type SeoPageSort, type SeoScope,
} from '@/src/lib/api/seoApi';
import {
  disconnectGsc, getGscConfigured, inspectPage, listGscProperties, refreshSeoInsights, removeKeyword, saveKeyword, saveSeoSettings,
  selectGscProperty, syncGsc,
  updateKeywordTags,
} from '@/src/lib/api/seoConnectionApi';
import type { SavedSource } from '@/src/lib/api/seoSchemas';
import { AuditQueryError, unwrap } from '@/src/features/audit/useAudit';

const notFound = (what: string) => new AuditQueryError('PROJECT_NOT_FOUND', `${what} is not available for this project.`);

/** Connection, sync and data coverage. Re-read every 5 s while a synchronization is queued or running. */
export function useSeoStatus(projectId: string) {
  return useQuery({
    queryKey: queryKeys.seoStatus(projectId),
    queryFn: async ({ signal }) => {
      const status = unwrap(await getSeoStatus(projectId, { signal }), 'Could not load the Search Console status.');
      if (!status) throw notFound('SEO Intelligence');
      return status;
    },
    refetchInterval: (query) => (query.state.data?.sync && ['queued', 'running'].includes(query.state.data.sync.status) ? 5_000 : false),
  });
}

/** Whether the server has Google OAuth configured (a server setting, not per project). */
export function useGscConfigured() {
  return useQuery({
    queryKey: queryKeys.seoConfigured(),
    queryFn: async () => unwrap(await getGscConfigured(), 'Could not check the Search Console setup.').configured,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export function useGscProperties(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.seoProperties(projectId),
    enabled,
    queryFn: async () => unwrap(await listGscProperties(projectId), 'Could not load Search Console properties.'),
    staleTime: 0,
    retry: false,
  });
}

function useProjectData<T>(projectId: string, kind: string, input: object, enabled: boolean, load: (signal: AbortSignal) => Promise<T | null>,
  what: string) {
  return useQuery({
    queryKey: queryKeys.seoData(projectId, kind, input),
    enabled,
    queryFn: async ({ signal }) => {
      const data = await load(signal);
      if (data === null) throw notFound(what);
      return data;
    },
    placeholderData: (previous) => previous,
  });
}

export function useSeoPerformance(projectId: string, scope: SeoScope | null) {
  return useProjectData(projectId, 'performance', scope ?? {}, Boolean(scope),
    async (signal) => unwrap(await getSeoPerformance(projectId, scope as SeoScope, { signal }), 'Could not load search performance.'),
    'Search performance');
}

export type RowsInput = { dimension: RowDimension; filters: RowFilters; sort: RowSort; cursor: string | null; limit?: number };
export function useSeoRows(projectId: string, scope: SeoScope | null, input: RowsInput) {
  return useProjectData(projectId, 'rows', { scope, input }, Boolean(scope),
    async (signal) => unwrap(await getSeoRows(projectId, scope as SeoScope, input.dimension, input, { signal }), 'Could not load Search Console rows.'),
    'Search Console data');
}

export function useSeoQuery(projectId: string, scope: SeoScope | null, queryHash: string | null) {
  return useProjectData(projectId, 'query', { scope, queryHash }, Boolean(scope && queryHash),
    async (signal) => unwrap(await getSeoQuery(projectId, scope as SeoScope, queryHash ?? '', { signal }), 'Could not load the query.'), 'This query');
}

export type PagesInput = { filters: SeoPageFilters; sort: SeoPageSort; cursor: string | null };
export function useSeoPages(projectId: string, scope: SeoScope | null, input: PagesInput, enabled = true) {
  return useProjectData(projectId, 'pages', { scope, input }, Boolean(scope) && enabled,
    async (signal) => unwrap(await getSeoPages(projectId, scope as SeoScope, input, { signal }), 'Could not load pages.'), 'Pages');
}

export function useSeoPage(projectId: string, scope: SeoScope | null, pageKey: string | null) {
  return useProjectData(projectId, 'page', { scope, pageKey }, Boolean(scope && pageKey),
    async (signal) => unwrap(await getSeoPage(projectId, scope as SeoScope, pageKey ?? '', { signal }), 'Could not load the page.'), 'This page');
}

export function useSeoChanges(projectId: string, scope: SeoScope | null, input: ChangeInput, enabled = true) {
  return useProjectData(projectId, 'changes', { scope, input }, Boolean(scope?.range.compareStart) && enabled,
    async (signal) => unwrap(await getSeoChanges(projectId, scope as SeoScope, input, { signal }), 'Could not load the changes.'), 'Changes');
}

export function useSeoCandidates(projectId: string, input: { filters: CandidateFilters; sort: 'pages' | 'phrase'; cursor: string | null }) {
  return useProjectData(projectId, 'candidates', input, true,
    async (signal) => unwrap(await getSeoCandidates(projectId, input, { signal }), 'Could not load content candidates.'), 'Content candidates');
}

export function useSeoKeywordIdeas(projectId: string) {
  return useProjectData(projectId, 'ideas', {}, true,
    async (signal) => unwrap(await getSeoKeywordIdeas(projectId, { signal }), 'Could not load keyword ideas.'), 'Keyword ideas');
}

export function useSeoSavedKeywords(projectId: string, scope: SeoScope | null, input: { filters: SavedFilters; cursor: string | null }) {
  return useProjectData(projectId, 'saved', { scope, input }, Boolean(scope),
    async (signal) => unwrap(await getSeoSavedKeywords(projectId, scope as SeoScope, input, { signal }), 'Could not load saved keywords.'),
    'Saved keywords');
}

export function useSeoRecommendations(projectId: string, input: { filters: RecommendationFilters; cursor: string | null; limit?: number }) {
  return useProjectData(projectId, 'recommendations', input, true,
    async (signal) => unwrap(await getSeoRecommendations(projectId, input, { signal }), 'Could not load opportunities.'), 'Opportunities');
}

export function useSeoRecommendation(projectId: string, id: string | null) {
  return useProjectData(projectId, 'recommendation', { id }, Boolean(id),
    async (signal) => unwrap(await getSeoRecommendation(projectId, id ?? '', { signal }), 'Could not load the recommendation.'), 'This recommendation');
}

/** Mutations re-read everything of the project afterwards (status, rows, recommendations). */
function useSeoMutation<TInput, TOutput>(projectId: string, run: (input: TInput) => Promise<TOutput>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.seoProject(projectId) }),
  });
}

export const useSyncGsc = (projectId: string) =>
  useSeoMutation(projectId, async () => unwrap(await syncGsc(projectId), 'Could not start the synchronization.'));
export const useSelectProperty = (projectId: string) =>
  useSeoMutation(projectId, async (siteUrl: string) => unwrap(await selectGscProperty(projectId, siteUrl), 'Could not select the property.'));
export const useDisconnectGsc = (projectId: string) =>
  useSeoMutation(projectId, async (deleteData: boolean) => unwrap(await disconnectGsc(projectId, deleteData), 'Could not disconnect.'));
export const useRefreshInsights = (projectId: string) =>
  useSeoMutation(projectId, async () => unwrap(await refreshSeoInsights(projectId), 'Could not refresh the insights.'));

export function useSaveKeyword(projectId: string, organizationId: string) {
  return useSeoMutation(projectId, async (input: { keyword: string; source: SavedSource; tags?: string[] }) =>
    unwrap(await saveKeyword({ projectId, organizationId, ...input }), 'Could not save the keyword.'));
}
export const useUpdateKeywordTags = (projectId: string) =>
  useSeoMutation(projectId, async (input: { id: string; tags: string[] }) => unwrap(await updateKeywordTags(input.id, input.tags), 'Could not save the tags.'));
export const useRemoveKeyword = (projectId: string) =>
  useSeoMutation(projectId, async (id: string) => unwrap(await removeKeyword(id), 'Could not remove the keyword.'));
export const useInspectPage = (projectId: string) =>
  useSeoMutation(projectId, async (input: { pageKey: string; force: boolean }) =>
    unwrap(await inspectPage(projectId, input.pageKey, input.force), 'Could not inspect the URL in Google.'));
export const useSaveSeoSettings = (projectId: string) =>
  useSeoMutation(projectId, async (thresholds: Record<string, number>) =>
    unwrap(await saveSeoSettings(projectId, thresholds), 'Could not save the thresholds.'));