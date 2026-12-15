import { z } from 'zod';
import type { ApiResult } from '@/src/lib/types';
import { getSupabaseClient } from '@/src/lib/supabase/client';
import { apiErr, ok } from './client';
import type { SavedSource } from './seoSchemas';
import { MAX_TAGS, normalizeKeyword, normalizeTag, validTag } from './seoKeywords';
import { uuidSchema } from './workspaceDataSchema';

// Search Console connection actions (search-console Edge Function, Clerk-authenticated, role-checked on the server) and
// saved keyword writes (direct table writes under RLS: editors only, column grants). No token ever reaches the browser.

const errorSchema = z.object({ success: z.literal(false), error: z.object({ code: z.string(), message: z.string() }) });

export async function invoke<T>(body: Record<string, unknown>, schema: z.ZodType<T>, fallback: string): Promise<ApiResult<T>> {
  try {
    const { data, error } = await getSupabaseClient().functions.invoke('search-console', { body });
    if (error) {
      const context = (error as { context?: unknown }).context;
      if (context instanceof Response) {
        const parsed = errorSchema.safeParse(await context.clone().json().catch(() => null));
        if (parsed.success) return apiErr(parsed.data.error.code, parsed.data.error.message, context.status >= 500 || context.status === 429);
      }
      return apiErr('GSC_REQUEST_FAILED', fallback);
    }
    const parsed = schema.safeParse(data);
    return parsed.success ? ok(parsed.data) : apiErr('INVALID_GSC_RESPONSE', 'The Search Console service returned an invalid response.', false);
  } catch {
    return apiErr('GSC_REQUEST_FAILED', fallback);
  }
}

const projectBody = (action: string, projectId: string, extra: Record<string, unknown> = {}) => ({ action, projectId, ...extra });
const badProject = <T>(): ApiResult<T> => apiErr('INVALID_PROJECT_ID', 'The project ID is invalid.', false);

export function getGscConfigured(): Promise<ApiResult<{ configured: boolean }>> {
  return invoke({ action: 'config' }, z.object({ success: z.literal(true), configured: z.boolean() }), 'Could not check the Search Console setup.');
}

export async function startGscConnection(projectId: string): Promise<ApiResult<{ authorizationUrl: string }>> {
  if (!uuidSchema.safeParse(projectId).success) return badProject();
  const schema = z.object({ success: z.literal(true), authorizationUrl: z.string().url()
    .refine((value) => new URL(value).protocol === 'https:' || new URL(value).hostname === 'localhost', 'unexpected authorization URL') });
  return invoke(projectBody('start', projectId), schema, 'Could not start connecting Search Console.');
}

export function completeGscConnection(code: string, state: string): Promise<ApiResult<{ projectId: string; status: string }>> {
  const schema = z.object({ success: z.literal(true), projectId: uuidSchema, status: z.string() });
  return invoke({ action: 'callback', code, state }, schema, 'Could not complete the Google authorization.');
}

export const gscPropertySchema = z.object({
  siteUrl: z.string(), type: z.enum(['domain', 'url_prefix']), permissionLevel: z.string(), match: z.enum(['exact', 'partial', 'none']),
  selectable: z.boolean(), note: z.string(),
});
export type GscProperty = z.infer<typeof gscPropertySchema>;

export type GscPropertyList = { selected: string | null; expected: string | null; properties: GscProperty[] };

export async function listGscProperties(projectId: string): Promise<ApiResult<GscPropertyList>> {
  if (!uuidSchema.safeParse(projectId).success) return badProject();
  const schema = z.object({
    success: z.literal(true), selected: z.string().nullable(), expected: z.string().url().max(2048).nullable().catch(null),
    properties: z.array(gscPropertySchema),
  });
  return invoke(projectBody('properties', projectId), schema, 'Could not load Search Console properties.');
}

const syncResultSchema = z.union([
  z.object({ runId: uuidSchema, created: z.boolean() }),
  z.object({ error: z.object({ code: z.string(), message: z.string() }) }),
]);

export async function selectGscProperty(projectId: string, siteUrl: string) {
  if (!uuidSchema.safeParse(projectId).success) return badProject<never>();
  const schema = z.object({ success: z.literal(true), status: z.literal('active'), propertyChanged: z.boolean(), sync: syncResultSchema });
  return invoke(projectBody('select', projectId, { siteUrl }), schema, 'Could not select the property.');
}

export async function syncGsc(projectId: string) {
  if (!uuidSchema.safeParse(projectId).success) return badProject<never>();
  const schema = z.object({ success: z.literal(true), sync: z.object({ runId: uuidSchema, created: z.boolean() }) });
  return invoke(projectBody('sync', projectId), schema, 'Could not start the synchronization.');
}

export async function disconnectGsc(projectId: string, deleteData: boolean) {
  if (!uuidSchema.safeParse(projectId).success) return badProject<never>();
  const schema = z.object({ success: z.literal(true), status: z.literal('disconnected'), dataDeleted: z.boolean(), revokedAtGoogle: z.boolean() });
  return invoke(projectBody('disconnect', projectId, { deleteData }), schema, 'Could not disconnect Search Console.');
}

export async function refreshSeoInsights(projectId: string) {
  if (!uuidSchema.safeParse(projectId).success) return badProject<never>();
  return invoke(projectBody('refresh_insights', projectId), z.object({ success: z.literal(true) }), 'Could not refresh the insights.');
}

const DIGEST = /^[0-9a-f]{64}$/;

/** Asks Google's URL Inspection API about one page (editors; cached 24 h, at most 100 requests per project a day). */
export async function inspectPage(projectId: string, pageKey: string, force: boolean) {
  if (!uuidSchema.safeParse(projectId).success || !DIGEST.test(pageKey)) return apiErr<never>('INVALID_FILTER', 'The page is invalid.', false);
  const schema = z.object({ success: z.literal(true), cached: z.boolean(), verdict: z.string().nullable().optional(),
    inspectedAt: z.string().nullable().optional() });
  return invoke(projectBody('inspect', projectId, { pageKey, force }), schema, 'Could not inspect the URL in Google.');
}

/** Saves the project's evidence thresholds (validated again on the server; an empty object restores the defaults). */
export async function saveSeoSettings(projectId: string, thresholds: Record<string, number>) {
  if (!uuidSchema.safeParse(projectId).success) return badProject<never>();
  const schema = z.object({ success: z.literal(true), thresholds: z.record(z.string(), z.number()) });
  return invoke(projectBody('settings', projectId, { thresholds }), schema, 'Could not save the thresholds.');
}

// Saved keywords ---------------------------------------------------------------------------------------------------

export async function saveKeyword(input: { projectId: string; organizationId: string; keyword: string;
  source: SavedSource; tags?: string[] }): Promise<ApiResult<{ id: string }>> {
  const keyword = normalizeKeyword(input.keyword);
  const tags = (input.tags ?? []).map(normalizeTag);
  if (!uuidSchema.safeParse(input.projectId).success || keyword.length < 1 || keyword.length > 200 || tags.length > MAX_TAGS || !tags.every(validTag)) {
    return apiErr('INVALID_KEYWORD', 'Enter a keyword of 1 to 200 characters and up to 10 short tags.', false);
  }
  const { data, error } = await getSupabaseClient().from('seo_saved_keywords')
    .insert({ project_id: input.projectId, organization_id: input.organizationId, keyword, source: input.source, tags }).select('id').single();
  if (error) {
    if (error.code === '23505') return apiErr('KEYWORD_EXISTS', 'This keyword is already saved.', false);
    if (error.code === '42501') return apiErr('INSUFFICIENT_PROJECT_PERMISSION', 'An owner, admin or editor role is required.', false);
    return apiErr('KEYWORD_SAVE_FAILED', 'The keyword could not be saved.');
  }
  const parsed = z.object({ id: uuidSchema }).safeParse(data);
  return parsed.success ? ok(parsed.data) : apiErr('KEYWORD_SAVE_FAILED', 'The keyword could not be saved.');
}

/** The project's saved keywords as text to id (read under RLS). */
export async function getSavedKeywordIds(projectId: string): Promise<ApiResult<Record<string, string>>> {
  if (!uuidSchema.safeParse(projectId).success) return badProject();
  const { data, error } = await getSupabaseClient().from('seo_saved_keywords').select('id,keyword').eq('project_id', projectId).limit(1000);
  const parsed = z.array(z.object({ id: uuidSchema, keyword: z.string() })).safeParse(data);
  if (error || !parsed.success) return apiErr('KEYWORD_QUERY_FAILED', 'The saved keywords could not be loaded.');
  return ok(Object.fromEntries(parsed.data.map((row) => [row.keyword, row.id])));
}

export async function updateKeywordTags(id: string, tags: string[]): Promise<ApiResult<null>> {
  const clean = [...new Set(tags.map(normalizeTag))];
  if (!uuidSchema.safeParse(id).success || clean.length > MAX_TAGS || !clean.every(validTag)) {
    return apiErr('INVALID_TAGS', 'Use up to 10 tags of letters, digits, spaces, - or _ (30 characters each).', false);
  }
  const { error } = await getSupabaseClient().from('seo_saved_keywords').update({ tags: clean }).eq('id', id);
  return error ? apiErr('KEYWORD_SAVE_FAILED', 'The tags could not be saved.') : ok(null);
}

export async function removeKeyword(id: string): Promise<ApiResult<null>> {
  if (!uuidSchema.safeParse(id).success) return apiErr('INVALID_KEYWORD', 'The keyword ID is invalid.', false);
  const { error } = await getSupabaseClient().from('seo_saved_keywords').delete().eq('id', id);
  return error ? apiErr('KEYWORD_SAVE_FAILED', 'The keyword could not be removed.') : ok(null);
}
