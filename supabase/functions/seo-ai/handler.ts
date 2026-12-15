// AI SEO Intelligence API (one function, one action per request). Every action needs a valid Clerk token and re-checks
// the caller's project membership on the server. Viewers may read stored results, tasks and suggestions; generating
// (which sends data to the provider and counts against the daily limits) and every write need an owner, admin or editor.
import { z } from 'zod';
import { runAiAction } from './actions-ai.ts';
import { runItemAction } from './actions-items.ts';
import { CORS_HEADERS, failure } from './responses.ts';
import { canEdit, type SeoAiDeps } from './types.ts';

const MAX_BODY_BYTES = 8_192;
const projectId = z.string().uuid();
const id = z.string().uuid();
const pageKey = z.string().regex(/^[0-9a-f]{64}$/);
const stored = z.enum(['summary', 'optimize', 'strategy', 'plan', 'event', 'recovery', 'competitive']);
const priority = z.enum(['high', 'medium', 'low']);
const effort = z.enum(['low', 'medium', 'high']);
const horizon = z.enum(['now', 'week', 'month']);

const taskSource = z.discriminatedUnion('type', [
  z.object({ type: z.literal('plan'), generationId: id, index: z.number().int().min(0).max(20) }).strict(),
  z.object({ type: z.literal('recommendation'), id, actionType: z.enum(['set_seo_title', 'set_meta_description']).optional() }).strict(),
  z.object({ type: z.literal('suggestion'), id }).strict(),
  z.object({ type: z.literal('finding'), findingId: id }).strict(),
  z.object({ type: z.literal('event'), eventId: id }).strict(),
  z.object({ type: z.literal('recovery'), updateId: id, key: z.string().regex(/^[a-z0-9_:.-]{1,120}$/),
    actionType: z.enum(['set_seo_title', 'set_meta_description']).optional() }).strict(),
  z.object({ type: z.literal('competitor'), key: z.string().regex(/^[a-z0-9_:.-]{1,120}$/),
    actionType: z.enum(['set_seo_title', 'set_meta_description']).optional() }).strict(),
  z.object({ type: z.literal('manual'), title: z.string().trim().min(1).max(200), action: z.string().trim().min(1).max(2000), priority,
    horizon }).strict(),
]);

export const requestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('status'), projectId }).strict(),
  z.object({ action: z.literal('latest'), projectId, kind: stored, pageKey: pageKey.optional(), eventId: id.optional(), updateId: id.optional() }).strict(),
  z.object({ action: z.literal('generate'), projectId, kind: stored, pageKey: pageKey.optional(), eventId: id.optional(), updateId: id.optional() }).strict(),
  z.object({ action: z.literal('ask'), projectId, conversationId: id.optional(), question: z.string().trim().min(2).max(1000) }).strict(),
  z.object({ action: z.literal('conversations'), projectId }).strict(),
  z.object({ action: z.literal('messages'), projectId, conversationId: id }).strict(),
  z.object({ action: z.literal('suggestions'), projectId, pageKey: pageKey.optional() }).strict(),
  z.object({ action: z.literal('suggestion_save'), projectId, generationId: id, index: z.number().int().min(0).max(20),
    proposed: z.string().trim().min(1).max(2000).optional() }).strict(),
  z.object({ action: z.literal('brief_save'), projectId, generationId: id, index: z.number().int().min(0).max(5) }).strict(),
  z.object({ action: z.literal('suggestion_update'), projectId, id, proposed: z.string().trim().min(1).max(2000) }).strict(),
  z.object({ action: z.literal('suggestion_dismiss'), projectId, id }).strict(),
  z.object({ action: z.literal('tasks'), projectId }).strict(),
  z.object({ action: z.literal('task_events'), projectId, taskId: id }).strict(),
  z.object({ action: z.literal('task_create'), projectId, from: taskSource }).strict(),
  z.object({ action: z.literal('task_update'), projectId, id, changes: z.object({ title: z.string().trim().min(1).max(200),
    action: z.string().trim().min(1).max(2000), notes: z.string().trim().max(2000), priority, effort, horizon }).partial().strict()
    .refine((changes) => Object.keys(changes).length > 0) }).strict(),
  z.object({ action: z.literal('task_transition'), projectId, id, to: z.enum(['suggested', 'in_progress', 'applied', 'rejected']) }).strict(),
]);
export type SeoAiRequest = z.infer<typeof requestSchema>;

const READ_ACTIONS = new Set<SeoAiRequest['action']>(['status', 'latest', 'conversations', 'messages', 'suggestions', 'tasks', 'task_events']);
const AI_ACTIONS = ['status', 'latest', 'generate', 'ask', 'conversations', 'messages'] as const;
type AiActionRequest = Extract<SeoAiRequest, { action: (typeof AI_ACTIONS)[number] }>;
const isAiAction = (body: SeoAiRequest): body is AiActionRequest => (AI_ACTIONS as readonly string[]).includes(body.action);

async function readBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export async function handleSeoAi(request: Request, deps: SeoAiDeps): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (request.method !== 'POST') return failure(405, 'METHOD_NOT_ALLOWED', 'Only POST requests are supported.');
  const auth = await deps.authenticate(request);
  if (!auth.ok) {
    return auth.misconfigured
      ? failure(503, 'CLERK_NOT_CONFIGURED', 'Clerk authentication is not configured for this function.')
      : failure(401, 'UNAUTHENTICATED', 'A valid Clerk bearer token is required.');
  }
  const parsed = requestSchema.safeParse(await readBody(request));
  if (!parsed.success) return failure(400, 'INVALID_REQUEST', 'The request is not a valid AI action.');
  const body = parsed.data;

  const project = await deps.store.loadProject(body.projectId);
  if (!project.ok) return failure(503, 'PROJECT_LOOKUP_FAILED', 'Could not load the website project.');
  const role = project.value ? await deps.store.loadRole(project.value.organizationId, auth.subject) : { ok: true as const, value: null };
  if (!role.ok) return failure(503, 'MEMBERSHIP_LOOKUP_FAILED', 'Could not validate project membership.');
  if (!project.value || !role.value) return failure(404, 'PROJECT_NOT_FOUND', 'Project not found or access denied.');
  if (!READ_ACTIONS.has(body.action) && !canEdit(role.value)) {
    return failure(403, 'INSUFFICIENT_PROJECT_PERMISSION', 'An owner, admin or editor role is required.');
  }
  const context = { deps, subject: auth.subject, project: project.value, role: role.value };
  return isAiAction(body) ? runAiAction(context, body) : runItemAction(context, body);
}
