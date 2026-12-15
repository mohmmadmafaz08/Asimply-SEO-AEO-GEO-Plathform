import { z } from 'zod';
import type { ApiResult } from '@/src/lib/types';
import { getSupabaseClient } from '@/src/lib/supabase/client';
import { apiErr, ok } from './client';
import { callAudit, type RpcOptions, validIds } from './auditRpc';
import {
  type CompetitorChangeList, competitorChangeListSchema, type CompetitorContextData, competitorContextSchema, type CompetitorFrequency, type CompetitorOverview,
  competitorOverviewSchema, type CompetitorRelevance, type CompetitorReportData, competitorReportSchema, type CompetitorSite, competitorSiteSchema,
} from './competitorSchemas';

// Competitor Intelligence (M9). Reads are public.competitor_* functions (security invoker under RLS). Writes and the
// analysis go through the competitors Edge Function, which checks the role, the address and the limits again. Nothing
// here reads a competitor website from the browser or changes any website.

const invalid = <T>(code: string): Promise<ApiResult<T>> => Promise.resolve(apiErr(code, 'The request was not valid.', false));
const errorSchema = z.object({ success: z.literal(false), error: z.object({ code: z.string(), message: z.string() }) });
const ITEM_KEY = /^[a-z0-9_:.-]{1,120}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const done = z.object({ success: z.literal(true) });

async function invoke<T>(body: Record<string, unknown> & { projectId: string }, schema: z.ZodType<T>, fallback: string): Promise<ApiResult<T>> {
  if (!validIds(body.projectId)) return invalid('INVALID_PROJECT_ID');
  try {
    const { data, error } = await getSupabaseClient().functions.invoke('competitors', { body });
    if (error) {
      const context = (error as { context?: unknown }).context;
      if (context instanceof Response) {
        const parsed = errorSchema.safeParse(await context.clone().json().catch(() => null));
        if (parsed.success) return apiErr(parsed.data.error.code, parsed.data.error.message, context.status >= 500 || context.status === 429);
      }
      return apiErr('COMPETITOR_REQUEST_FAILED', fallback);
    }
    const parsed = schema.safeParse(data);
    return parsed.success ? ok(parsed.data) : apiErr('INVALID_COMPETITOR_RESPONSE', 'The competitor service returned an invalid response.', false);
  } catch {
    return apiErr('COMPETITOR_REQUEST_FAILED', fallback);
  }
}

export function getCompetitorOverview(projectId: string, options: RpcOptions = {}): Promise<ApiResult<CompetitorOverview | null>> {
  return validIds(projectId) ? callAudit('competitor_overview', { p_project_id: projectId }, competitorOverviewSchema, options) : invalid('INVALID_PROJECT_ID');
}

export function getCompetitorReport(projectId: string, options: RpcOptions = {}): Promise<ApiResult<CompetitorReportData | null>> {
  return validIds(projectId) ? callAudit('competitor_report', { p_project_id: projectId }, competitorReportSchema, options) : invalid('INVALID_PROJECT_ID');
}

export function getCompetitorSite(projectId: string, competitorId: string, options: RpcOptions = {}): Promise<ApiResult<CompetitorSite | null>> {
  if (!validIds(projectId, competitorId)) return invalid('INVALID_FILTER');
  return callAudit('competitor_site', { p_project_id: projectId, p_competitor_id: competitorId }, competitorSiteSchema, options);
}

export type ChangeFilters = { competitorId: string | null; status: 'new' | 'reviewed' | null };

export function getCompetitorChanges(projectId: string, filters: ChangeFilters, options: RpcOptions = {}): Promise<ApiResult<CompetitorChangeList | null>> {
  if (!validIds(projectId, ...(filters.competitorId ? [filters.competitorId] : []))) return invalid('INVALID_FILTER');
  return callAudit('competitor_change_list', { p_project_id: projectId, p_competitor_id: filters.competitorId, p_status: filters.status }, competitorChangeListSchema, options);
}

/** Competitor changes whose observation period overlaps the given days. The overlap says nothing about a cause. */
export function getCompetitorContext(projectId: string, start: string, end: string, options: RpcOptions = {}): Promise<ApiResult<CompetitorContextData | null>> {
  if (!validIds(projectId) || !DATE.test(start) || !DATE.test(end)) return invalid('INVALID_FILTER');
  return callAudit('competitor_context', { p_project_id: projectId, p_start: start, p_end: end }, competitorContextSchema, options);
}

/** Whether this server may read competitor websites, and whether the project is verified. */
export function getCompetitorStatus(projectId: string) {
  return invoke({ action: 'status', projectId }, done.extend({ enabled: z.boolean(), verified: z.boolean() }), 'Could not check whether competitor analysis is available.');
}

export type CompetitorDetails = { name: string; relevance: CompetitorRelevance; note: string };

export function addCompetitor(projectId: string, input: CompetitorDetails & { url: string }) {
  const url = input.url.trim();
  if (!url || url.length > 2048) return invalid<never>('INVALID_URL');
  const name = input.name.trim();
  const note = input.note.trim();
  return invoke({ action: 'add', projectId, url, relevance: input.relevance, ...(name ? { name } : {}), ...(note ? { note } : {}) },
    done.extend({ id: z.string().uuid(), domain: z.string() }), 'Could not add the competitor.');
}

export function updateCompetitor(projectId: string, id: string, changes: CompetitorDetails) {
  if (!validIds(id)) return invalid<never>('INVALID_REQUEST');
  return invoke({ action: 'update', projectId, id, changes: { name: changes.name.trim(), relevance: changes.relevance, note: changes.note.trim() } }, done,
    'Could not save the competitor.');
}

export function removeCompetitor(projectId: string, id: string) {
  return validIds(id) ? invoke({ action: 'remove', projectId, id }, done, 'Could not remove the competitor.') : invalid<never>('INVALID_REQUEST');
}

/** refresh: read every website again even when a reading from the last 12 hours exists. */
export function analyzeCompetitors(projectId: string, refresh: boolean) {
  return invoke({ action: 'analyze', projectId, refresh }, done.extend({ runId: z.string().uuid(), alreadyRunning: z.boolean() }), 'Could not start the analysis.');
}

export function saveCompetitorSchedule(projectId: string, frequency: CompetitorFrequency) {
  return invoke({ action: 'schedule', projectId, frequency }, done, 'Could not save the schedule.');
}

export type OpportunityDecision = { key: string; status: 'open' | 'dismissed'; actionText?: string; note?: string };

export function saveOpportunityDecision(projectId: string, input: OpportunityDecision) {
  if (!ITEM_KEY.test(input.key)) return invalid<never>('INVALID_REQUEST');
  const actionText = input.actionText?.trim();
  const note = input.note?.trim();
  return invoke({ action: 'opportunity', projectId, key: input.key, status: input.status, ...(actionText ? { actionText } : {}), ...(note ? { note } : {}) }, done,
    'Could not save the decision.');
}

/** ids null: every change of the project. */
export function reviewChanges(projectId: string, ids: string[] | null, reviewed: boolean) {
  if (ids && !validIds(...ids)) return invalid<never>('INVALID_REQUEST');
  return invoke({ action: 'review', projectId, reviewed, ...(ids ? { ids } : {}) }, done.extend({ updated: z.number() }), 'Could not update the changes.');
}
