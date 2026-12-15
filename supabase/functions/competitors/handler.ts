// Competitor Intelligence API (one function, one action per request). Every action needs a valid Clerk token and
// re-checks the caller's project membership; every write needs an owner, admin or editor (checked again in SQL). Members
// read stored results through the database's read functions, not here. No action writes to a website, and adding a
// competitor never verifies it or grants any permission over it.
import { z } from 'zod';
import { parseCompetitorTarget } from '../_shared/competitors/target.ts';
import { CORS_HEADERS, databaseFailure, failure, jsonResponse } from './responses.ts';
import type { CompetitorsDeps, ProjectRecord } from './types.ts';

const MAX_BODY_BYTES = 8_192;
const projectId = z.string().uuid();
const relevance = z.enum(['high', 'medium', 'low', 'unknown']);
const name = z.string().trim().max(120);
const note = z.string().trim().max(500);

export const requestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('status'), projectId }).strict(),
  z.object({ action: z.literal('add'), projectId, url: z.string().trim().min(1).max(2048), name: name.optional(), relevance: relevance.optional(), note: note.optional() }).strict(),
  z.object({ action: z.literal('update'), projectId, id: z.string().uuid(), changes: z.object({ name, relevance, note }).partial().strict()
    .refine((changes) => Object.keys(changes).length > 0) }).strict(),
  z.object({ action: z.literal('remove'), projectId, id: z.string().uuid() }).strict(),
  z.object({ action: z.literal('analyze'), projectId, refresh: z.boolean().optional() }).strict(),
  z.object({ action: z.literal('schedule'), projectId, frequency: z.enum(['off', 'weekly', 'monthly']) }).strict(),
  z.object({ action: z.literal('opportunity'), projectId, key: z.string().regex(/^[a-z0-9_:.-]{1,120}$/), status: z.enum(['open', 'dismissed']),
    actionText: z.string().trim().max(2000).optional(), note: note.optional() }).strict(),
  z.object({ action: z.literal('review'), projectId, ids: z.array(z.string().uuid()).min(1).max(200).optional(), reviewed: z.boolean() }).strict(),
]);
export type CompetitorsRequest = z.infer<typeof requestSchema>;
type Context = { deps: CompetitorsDeps; subject: string; project: ProjectRecord };

async function readBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The comparison follows a change to the list. A failure here never undoes the change: the next analysis rebuilds it. */
async function rebuild({ deps, project }: Context): Promise<void> {
  try {
    await deps.refreshReport(project.id);
  } catch {
    deps.log('competitors.rebuild_failed', { project_id: project.id });
  }
}

async function add(context: Context, body: Extract<CompetitorsRequest, { action: 'add' }>): Promise<Response> {
  const { deps, project, subject } = context;
  const parsed = parseCompetitorTarget(body.url, { projectDomain: project.domain });
  if (!parsed.ok) return failure(400, parsed.code.toUpperCase(), parsed.message);
  const { domain, host } = parsed.target;
  const listed = await deps.contextCompetitors(project.id);
  const suggested = listed.some((raw) => {
    const item = parseCompetitorTarget(raw, { projectDomain: project.domain });
    return item.ok && item.target.domain === domain;
  });
  const saved = await deps.add(project.id, { domain, host, name: body.name ?? null, note: body.note ?? null, relevance: body.relevance ?? 'unknown',
    source: suggested ? 'business_context' : 'manual' }, subject);
  return saved.ok ? jsonResponse({ success: true, id: saved.value, domain }) : databaseFailure(saved.code, 'The competitor could not be saved.');
}

async function analyze({ deps, project, subject }: Context, refresh: boolean): Promise<Response> {
  if (!deps.enabled()) return failure(503, 'COMPETITOR_ANALYSIS_NOT_CONFIGURED', 'Reading competitor websites is not enabled on this server.');
  if (!deps.eventsConfigured()) return failure(503, 'INNGEST_NOT_CONFIGURED', 'Background processing is not configured on the server.');
  const run = await deps.createRun(project.id, refresh, subject);
  if (!run.ok) return databaseFailure(run.code, 'The analysis could not be started.');
  if (!run.value.created) return jsonResponse({ success: true, runId: run.value.id, alreadyRunning: true });
  try {
    await deps.dispatch(run.value.id, project.id);
  } catch {
    await deps.failRun(run.value.id, 'DISPATCH_FAILED');
    return failure(503, 'DISPATCH_FAILED', 'The analysis could not be handed to background processing. Try again shortly.');
  }
  deps.log('competitors.analysis_requested', { project_id: project.id, run_id: run.value.id });
  return jsonResponse({ success: true, runId: run.value.id, alreadyRunning: false }, 202);
}

async function run(context: Context, body: CompetitorsRequest): Promise<Response> {
  const { deps, project, subject } = context;
  switch (body.action) {
    case 'status': return jsonResponse({ success: true, enabled: deps.enabled() && deps.eventsConfigured(), verified: project.verificationStatus === 'verified' && !project.archived });
    case 'add': return add(context, body);
    case 'analyze': return analyze(context, body.refresh ?? false);
    case 'update': {
      const saved = await deps.update(project.id, body.id, body.changes, subject);
      if (!saved.ok) return databaseFailure(saved.code, 'The competitor could not be saved.');
      await rebuild(context);
      return jsonResponse({ success: true });
    }
    case 'remove': {
      const removed = await deps.remove(project.id, body.id, subject);
      if (!removed.ok) return databaseFailure(removed.code, 'The competitor could not be removed.');
      await rebuild(context);
      return jsonResponse({ success: true });
    }
    case 'schedule': {
      const saved = await deps.schedule(project.id, body.frequency, subject);
      return saved.ok ? jsonResponse({ success: true, frequency: body.frequency }) : databaseFailure(saved.code, 'The schedule could not be saved.');
    }
    case 'opportunity': {
      const saved = await deps.decide(project.id, { key: body.key, status: body.status, action: body.actionText ?? null, note: body.note ?? null }, subject);
      return saved.ok ? jsonResponse({ success: true, status: body.status }) : databaseFailure(saved.code, 'The decision could not be saved.');
    }
    case 'review': {
      const saved = await deps.review(project.id, body.ids ?? null, body.reviewed, subject);
      return saved.ok ? jsonResponse({ success: true, updated: saved.value }) : databaseFailure(saved.code, 'The changes could not be updated.');
    }
  }
}

export async function handleCompetitors(request: Request, deps: CompetitorsDeps): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (request.method !== 'POST') return failure(405, 'METHOD_NOT_ALLOWED', 'Only POST requests are supported.');
  const auth = await deps.authenticate(request);
  if (!auth.ok) {
    return auth.misconfigured ? failure(503, 'CLERK_NOT_CONFIGURED', 'Clerk authentication is not configured for this function.')
      : failure(401, 'UNAUTHENTICATED', 'A valid Clerk bearer token is required.');
  }
  const parsed = requestSchema.safeParse(await readBody(request));
  if (!parsed.success) return failure(400, 'INVALID_REQUEST', 'The request is not a valid competitor action.');
  const project = await deps.loadProject(parsed.data.projectId);
  if (!project.ok) return failure(503, 'PROJECT_LOOKUP_FAILED', 'Could not load the website project.');
  const role = project.value ? await deps.loadRole(project.value.organizationId, auth.subject) : { ok: true as const, value: null };
  if (!role.ok) return failure(503, 'MEMBERSHIP_LOOKUP_FAILED', 'Could not validate project membership.');
  if (!project.value || !role.value) return failure(404, 'PROJECT_NOT_FOUND', 'Project not found or access denied.');
  if (parsed.data.action !== 'status' && role.value === 'viewer') {
    return failure(403, 'INSUFFICIENT_PROJECT_PERMISSION', 'An owner, admin or editor role is required.');
  }
  return run({ deps, subject: auth.subject, project: project.value }, parsed.data);
}
