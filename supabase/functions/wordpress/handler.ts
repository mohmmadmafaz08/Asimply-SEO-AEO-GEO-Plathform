// WordPress integration API (one function, one action per request; docs/architecture/m6-wordpress-action-engine.md
// §11.3). Every action needs a valid Clerk token and re-checks project membership and role here; the database
// functions check the role again, against organization_members, for every change.
import { z } from 'zod';
import * as connection from './actions-connection.ts';
import * as task from './actions-task.ts';
import { CORS_HEADERS, failure } from './responses.ts';
import { type Context, isApprover, isEditor, type WordpressDeps } from './types.ts';

const MAX_BODY_BYTES = 8_192;
const projectId = z.string().uuid();
const taskId = z.string().uuid();
const revision = z.number().int().min(1).max(1_000_000);

export const requestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('status'), projectId }).strict(),
  z.object({ action: z.literal('connect'), projectId, username: z.string().trim().min(1).max(60),
    applicationPassword: z.string().trim().min(1).max(200) }).strict(),
  z.object({ action: z.literal('test'), projectId }).strict(),
  z.object({ action: z.literal('disconnect'), projectId }).strict(),
  z.object({ action: z.literal('task_preview'), projectId, taskId }).strict(),
  z.object({ action: z.literal('task_propose'), projectId, taskId, proposed: z.string().min(1).max(2000) }).strict(),
  z.object({ action: z.literal('task_approve'), projectId, taskId, revision }).strict(),
  z.object({ action: z.literal('task_reject'), projectId, taskId }).strict(),
  z.object({ action: z.literal('task_apply'), projectId, taskId, revision }).strict(),
  z.object({ action: z.literal('task_rollback'), projectId, taskId }).strict(),
  z.object({ action: z.literal('task_verify'), projectId, taskId }).strict(),
]);
export type WordpressRequest = z.infer<typeof requestSchema>;

const APPROVER_ACTIONS = new Set<WordpressRequest['action']>(['connect', 'test', 'disconnect', 'task_approve', 'task_apply', 'task_rollback']);
const EDITOR_ACTIONS = new Set<WordpressRequest['action']>(['task_preview', 'task_propose', 'task_reject', 'task_verify']);

async function readBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function dispatch(context: Context, body: WordpressRequest): Promise<Response> {
  switch (body.action) {
    case 'status': return connection.status(context);
    case 'connect': return connection.connect(context, body.username, body.applicationPassword);
    case 'test': return connection.test(context);
    case 'disconnect': return connection.disconnect(context);
    case 'task_preview': return task.preview(context, body.taskId);
    case 'task_propose': return task.propose(context, body.taskId, body.proposed);
    case 'task_approve': return task.approve(context, body.taskId, body.revision);
    case 'task_reject': return task.reject(context, body.taskId);
    case 'task_apply': return task.apply(context, body.taskId, body.revision);
    case 'task_rollback': return task.rollback(context, body.taskId);
    case 'task_verify': return task.verify(context, body.taskId);
  }
}

export async function handleWordpress(request: Request, deps: WordpressDeps): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (request.method !== 'POST') return failure(405, 'METHOD_NOT_ALLOWED', 'Only POST requests are supported.');
  const auth = await deps.authenticate(request);
  if (!auth.ok) {
    return auth.misconfigured
      ? failure(503, 'CLERK_NOT_CONFIGURED', 'Clerk authentication is not configured for this function.')
      : failure(401, 'UNAUTHENTICATED', 'A valid Clerk bearer token is required.');
  }
  const parsed = requestSchema.safeParse(await readBody(request));
  if (!parsed.success) return failure(400, 'INVALID_REQUEST', 'The request is not a valid WordPress action.');
  const body = parsed.data;
  const project = await deps.store.loadProject(body.projectId);
  if (!project.ok) return failure(503, 'PROJECT_LOOKUP_FAILED', 'Could not load the website project.');
  const role = project.value ? await deps.store.loadRole(project.value.organizationId, auth.subject) : { ok: true as const, value: null };
  if (!role.ok) return failure(503, 'MEMBERSHIP_LOOKUP_FAILED', 'Could not validate project membership.');
  if (!project.value || !role.value) return failure(404, 'PROJECT_NOT_FOUND', 'Project not found or access denied.');
  if (APPROVER_ACTIONS.has(body.action) && !isApprover(role.value)) {
    return failure(403, 'INSUFFICIENT_PROJECT_PERMISSION', 'An owner or admin role is required.');
  }
  if (EDITOR_ACTIONS.has(body.action) && !isEditor(role.value)) {
    return failure(403, 'INSUFFICIENT_PROJECT_PERMISSION', 'An owner, admin or editor role is required.');
  }
  return dispatch({ deps, subject: auth.subject, project: project.value, role: role.value }, body);
}
