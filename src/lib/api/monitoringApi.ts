import { z } from 'zod';
import type { ApiResult } from '@/src/lib/types';
import { getSupabaseClient } from '@/src/lib/supabase/client';
import { apiErr, ok } from './client';
import { callAudit, compactFilters, type PageRequest, pageArgs, pageRequestError, type RpcOptions, validIds } from './auditRpc';
import {
  type EventDetail, eventDetailSchema, type EventList, eventListSchema, type EventStatus, type Frequency, type Monitored, monitoredSchema,
  type MonitoringStatus, monitoringStatusSchema,
} from './monitoringSchemas';
import { invoke } from './seoConnectionApi';
import type { SeoRange } from './seoApi';

// Search Console monitoring (M7). Reads are public.seo_* RPCs (security invoker under RLS); settings, alert status and
// re-evaluation go through the search-console Edge Function (role checked there and again in SQL); monitored pages and
// keyword groups are direct writes under RLS (editors only, column grants).

const DIGEST = /^[0-9a-f]{64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const invalid = <T>(code: string): ApiResult<T> => apiErr(code, 'The request was not valid.', false);

export function getMonitoringStatus(projectId: string, options: RpcOptions = {}): Promise<ApiResult<MonitoringStatus | null>> {
  if (!validIds(projectId)) return Promise.resolve(invalid('INVALID_PROJECT_ID'));
  return callAudit('seo_monitoring_status', { p_project_id: projectId }, monitoringStatusSchema, options);
}

export type EventFilters = { status?: EventStatus[]; severity?: string[]; scope?: string[]; direction?: string[]; condition?: string[] };

export function getEvents(projectId: string, input: { filters: EventFilters } & PageRequest, options: RpcOptions = {}): Promise<ApiResult<EventList | null>> {
  const problem = !validIds(projectId) ? 'INVALID_PROJECT_ID' : pageRequestError(input);
  if (problem) return Promise.resolve(invalid(problem));
  return callAudit('seo_events', { p_project_id: projectId, p_filters: compactFilters(input.filters), ...pageArgs(input) }, eventListSchema, options);
}

export function getEvent(projectId: string, eventId: string, options: RpcOptions = {}): Promise<ApiResult<EventDetail | null>> {
  if (!validIds(projectId, eventId)) return Promise.resolve(invalid('INVALID_FILTER'));
  return callAudit('seo_event', { p_project_id: projectId, p_event_id: eventId }, eventDetailSchema, options);
}

export function getMonitored(projectId: string, range: SeoRange, options: RpcOptions = {}): Promise<ApiResult<Monitored | null>> {
  const dates = [range.start, range.end, range.compareStart, range.compareEnd].filter((value): value is string => value !== null);
  if (!validIds(projectId) || !dates.every((value) => DATE.test(value))) return Promise.resolve(invalid('INVALID_RANGE'));
  return callAudit('seo_monitored', { p_project_id: projectId, p_start: range.start, p_end: range.end, p_compare_start: range.compareStart,
    p_compare_end: range.compareEnd }, monitoredSchema, options);
}

const body = (action: string, projectId: string, extra: Record<string, unknown> = {}) => ({ action, projectId, ...extra });

export function saveMonitoringSettings(projectId: string, input: { enabled: boolean; frequency: Frequency; thresholds: Record<string, number> }) {
  if (!validIds(projectId)) return Promise.resolve(invalid<never>('INVALID_PROJECT_ID'));
  return invoke(body('monitoring_settings', projectId, input), z.object({ success: z.literal(true) }), 'Could not save the monitoring settings.');
}

export function setEventStatus(projectId: string, eventId: string, status: EventStatus, note?: string) {
  if (!validIds(projectId, eventId)) return Promise.resolve(invalid<never>('INVALID_FILTER'));
  const trimmed = note?.trim();
  return invoke(body('event_status', projectId, { eventId, status, ...(trimmed ? { note: trimmed.slice(0, 500) } : {}) }),
    z.object({ success: z.literal(true), changed: z.boolean() }), 'Could not change the alert status.');
}

/** Re-runs the rules on the data already collected (no Google request); at most every two minutes per project. */
export function evaluateMonitoring(projectId: string) {
  if (!validIds(projectId)) return Promise.resolve(invalid<never>('INVALID_PROJECT_ID'));
  const summary = z.object({ outcome: z.string(), dataThrough: z.string().nullable(), opened: z.number(), updated: z.number(), cleared: z.number() });
  return invoke(body('evaluate_monitoring', projectId), z.object({ success: z.literal(true), monitoring: summary }), 'Could not evaluate monitoring.');
}

const bytea = (hex: string) => `\\x${hex}`;

export async function monitorPage(projectId: string, organizationId: string, pageKey: string): Promise<ApiResult<null>> {
  if (!validIds(projectId, organizationId) || !DIGEST.test(pageKey)) return invalid('INVALID_PAGE');
  const { error } = await getSupabaseClient().from('seo_monitored_pages')
    .insert({ project_id: projectId, organization_id: organizationId, page_key: bytea(pageKey) });
  if (!error || error.code === '23505') return ok(null);
  if (error.code === '42501') return apiErr('INSUFFICIENT_PROJECT_PERMISSION', 'An owner, admin or editor role is required.', false);
  if (error.message.includes('ML001')) return apiErr('MONITORED_PAGE_LIMIT', 'A project can monitor up to 50 pages. Stop monitoring one first.', false);
  return apiErr('MONITOR_SAVE_FAILED', 'The page could not be added to monitoring.');
}

export async function stopMonitoringPage(id: string): Promise<ApiResult<null>> {
  if (!validIds(id)) return invalid('INVALID_PAGE');
  const { error } = await getSupabaseClient().from('seo_monitored_pages').delete().eq('id', id);
  return error ? apiErr('MONITOR_SAVE_FAILED', 'The page could not be removed from monitoring.') : ok(null);
}

/** Topic group: 1–60 characters, single spaces, no control characters or angle brackets (checked again by the database). */
export function normalizeGroup(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}
export const validGroup = (value: string) => value.length >= 1 && value.length <= 60 && !/[<>\p{Cc}]/u.test(value);

export async function updateKeywordMonitoring(id: string, input: { topicGroup: string | null; targetPageKey: string | null }): Promise<ApiResult<null>> {
  const group = input.topicGroup === null ? null : normalizeGroup(input.topicGroup) || null;
  if (!validIds(id) || (group !== null && !validGroup(group)) || (input.targetPageKey !== null && !DIGEST.test(input.targetPageKey))) {
    return apiErr('INVALID_KEYWORD', 'Use a topic group of 1 to 60 characters without < or >.', false);
  }
  const { error } = await getSupabaseClient().from('seo_saved_keywords')
    .update({ topic_group: group, target_page_key: input.targetPageKey ? bytea(input.targetPageKey) : null }).eq('id', id);
  return error ? apiErr('KEYWORD_SAVE_FAILED', 'The keyword could not be updated.') : ok(null);
}
