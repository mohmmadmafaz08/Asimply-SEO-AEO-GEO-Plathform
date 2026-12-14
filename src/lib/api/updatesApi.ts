import { z } from 'zod';
import type { ApiResult } from '@/src/lib/types';
import { apiErr } from './client';
import { callAudit, type RpcOptions, validIds } from './auditRpc';
import { type UpdateDetail, updateDetailSchema, type UpdateList, updateListSchema } from './updatesSchemas';
import { invoke } from './seoConnectionApi';

// Algorithm updates (M8). Reads are public.seo_search_updates / seo_search_update (security invoker under RLS; the
// official updates are shared, the assessments and decisions are the project's own). An on-demand assessment and the
// team's recovery decisions go through the search-console Edge Function (role checked there and again in SQL).
// Nothing here calls Google or changes a website.

const invalid = <T>(code: string): ApiResult<T> => apiErr(code, 'The request was not valid.', false);
const ITEM_KEY = /^[a-z0-9_:.-]{1,120}$/;

export function getSearchUpdates(projectId: string, options: RpcOptions = {}): Promise<ApiResult<UpdateList | null>> {
  if (!validIds(projectId)) return Promise.resolve(invalid('INVALID_PROJECT_ID'));
  return callAudit('seo_search_updates', { p_project_id: projectId }, updateListSchema, options);
}

export function getSearchUpdate(projectId: string, updateId: string, options: RpcOptions = {}): Promise<ApiResult<UpdateDetail | null>> {
  if (!validIds(projectId, updateId)) return Promise.resolve(invalid('INVALID_FILTER'));
  return callAudit('seo_search_update', { p_project_id: projectId, p_update_id: updateId }, updateDetailSchema, options);
}

/** Re-assesses every update on the data already collected (no Google request); at most every two minutes per project. */
export function assessUpdates(projectId: string) {
  if (!validIds(projectId)) return Promise.resolve(invalid<never>('INVALID_PROJECT_ID'));
  const summary = z.object({ assessed: z.number(), stored: z.number(), stale: z.number(), dataThrough: z.string().nullable() });
  return invoke({ action: 'assess_updates', projectId }, z.object({ success: z.literal(true), assessment: summary }), 'Could not assess the updates.');
}

export type RecoveryDecisionInput = { updateId: string; key: string; status: 'open' | 'dismissed'; actionText?: string; note?: string };

export function saveRecoveryDecision(projectId: string, input: RecoveryDecisionInput) {
  if (!validIds(projectId, input.updateId) || !ITEM_KEY.test(input.key)) return Promise.resolve(invalid<never>('INVALID_REQUEST'));
  const actionText = input.actionText?.trim();
  const note = input.note?.trim();
  if ((actionText && actionText.length > 2000) || (note && note.length > 500)) {
    return Promise.resolve(apiErr<never>('INVALID_REQUEST', 'Keep the action under 2,000 characters and the note under 500.', false));
  }
  return invoke({ action: 'recovery_item', projectId, updateId: input.updateId, key: input.key, status: input.status,
    ...(actionText ? { actionText } : {}), ...(note ? { note } : {}) },
  z.object({ success: z.literal(true), status: z.string() }), 'Could not save the decision.');
}
