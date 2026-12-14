// Google Search Console connection API (one function, one action per request). Every action requires a valid Clerk
// token; every project action re-checks the caller's membership and role on the server. Responses never contain
// tokens, authorization codes or verifiers.
import { z } from 'zod';
import { thresholdOverridesSchema } from '../_shared/seo/insights/thresholds.ts';
import { monitoringOverridesSchema } from '../_shared/seo/monitoring/thresholds.ts';
import { authorizeProject, EDITOR_ROLES } from './access.ts';
import { runCallback, runProjectAction } from './actions.ts';
import { CORS_HEADERS, failure, jsonResponse } from './responses.ts';
import type { SearchConsoleDeps } from './types.ts';

const MAX_BODY_BYTES = 8_192;
const projectId = z.string().uuid();

export const requestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('config') }).strict(),
  z.object({ action: z.literal('start'), projectId }).strict(),
  z.object({
    action: z.literal('callback'),
    code: z.string().min(10).max(2048).regex(/^[\x21-\x7e]+$/),
    state: z.string().min(32).max(128).regex(/^[A-Za-z0-9_-]+$/),
  }).strict(),
  z.object({ action: z.literal('properties'), projectId }).strict(),
  z.object({ action: z.literal('select'), projectId, siteUrl: z.string().min(1).max(2048) }).strict(),
  z.object({ action: z.literal('sync'), projectId }).strict(),
  z.object({ action: z.literal('disconnect'), projectId, deleteData: z.boolean() }).strict(),
  z.object({ action: z.literal('refresh_insights'), projectId }).strict(),
  z.object({ action: z.literal('inspect'), projectId, pageKey: z.string().regex(/^[0-9a-f]{64}$/), force: z.boolean().optional() }).strict(),
  z.object({ action: z.literal('settings'), projectId, thresholds: thresholdOverridesSchema }).strict(),
  z.object({ action: z.literal('monitoring_settings'), projectId, enabled: z.boolean(), frequency: z.enum(['daily', 'every_3_days', 'weekly']),
    thresholds: monitoringOverridesSchema }).strict(),
  z.object({ action: z.literal('event_status'), projectId, eventId: z.string().uuid(),
    status: z.enum(['new', 'investigating', 'resolved', 'ignored']), note: z.string().trim().max(500).optional() }).strict(),
  z.object({ action: z.literal('evaluate_monitoring'), projectId }).strict(),
  z.object({ action: z.literal('assess_updates'), projectId }).strict(),
  z.object({ action: z.literal('recovery_item'), projectId, updateId: z.string().uuid(), key: z.string().regex(/^[a-z0-9_:.-]{1,120}$/),
    status: z.enum(['open', 'dismissed']), actionText: z.string().trim().max(2000).optional(), note: z.string().trim().max(500).optional() }).strict(),
]);
export type SearchConsoleRequest = z.infer<typeof requestSchema>;

async function readBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export async function handleSearchConsole(request: Request, deps: SearchConsoleDeps): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (request.method !== 'POST') return failure(405, 'METHOD_NOT_ALLOWED', 'Only POST requests are supported.');

  const auth = await deps.authenticate(request);
  if (!auth.ok) {
    return auth.misconfigured
      ? failure(503, 'CLERK_NOT_CONFIGURED', 'Clerk authentication is not configured for this function.')
      : failure(401, 'UNAUTHENTICATED', 'A valid Clerk bearer token is required.');
  }
  const parsed = requestSchema.safeParse(await readBody(request));
  if (!parsed.success) return failure(400, 'INVALID_REQUEST', 'The request is not a valid Search Console action.');
  const body = parsed.data;

  const config = deps.config();
  if (body.action === 'config') return jsonResponse({ success: true, configured: config !== null && deps.eventsConfigured() });
  if (!config) return failure(503, 'GSC_NOT_CONFIGURED', 'Google Search Console is not configured on this server.');

  const context = { deps, config, subject: auth.subject };
  if (body.action === 'callback') return runCallback(context, body);

  // Every project action needs an owner, admin or editor; viewers read through the RPCs only.
  const access = await authorizeProject(deps, body.projectId, auth.subject, EDITOR_ROLES);
  if (!access.ok) return access.response;
  return runProjectAction({ ...context, project: access.project, role: access.role }, body);
}
