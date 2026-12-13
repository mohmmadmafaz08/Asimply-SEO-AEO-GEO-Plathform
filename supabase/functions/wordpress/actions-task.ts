// Executable task actions (M6 §11.3). The current value is always read from WordPress by the server, never taken
// from the browser; the database binds the approval to the exact revision, object, field, before-value and value,
// and refuses any transition, role or revision it does not allow. Apply and rollback only queue the write: the
// worker performs it under a durable operation key.
import type { ConnectorClient, WpObject } from '../_shared/wordpress/client.ts';
import { executionView } from '../_shared/wordpress/execution.ts';
import { wpWriteEvent } from '../_shared/wordpress/events.ts';
import { apiTaskRow, type ConnectionRecord, type TaskRecord } from '../_shared/wordpress/records.ts';
import { normalizeValue, PROBLEM_MESSAGES, valueProblem, valueWarnings, type ValueWarning } from '../_shared/wordpress/values.ts';
import { checkOnce } from '../_shared/wordpress/worker.ts';
import { siteUrlOf } from '../_shared/wordpress/checks.ts';
import { connectedClient } from './actions-connection.ts';
import { connectorFailure, databaseFailure, failure, jsonResponse, unavailable } from './responses.ts';
import type { Context } from './types.ts';

type Loaded = { task: TaskRecord; execution: NonNullable<TaskRecord['execution']> };
const CHECK_INTERVAL_MS = 15_000;

async function loadExecutable(context: Context, taskId: string): Promise<Loaded | Response> {
  const loaded = await context.deps.store.loadTask(context.project.id, taskId);
  if (!loaded.ok) return unavailable('load the task');
  if (!loaded.value) return failure(404, 'NOT_FOUND', 'The task was not found in this project.');
  if (!loaded.value.execution || !loaded.value.actionType) return failure(400, 'NOT_EXECUTABLE', 'This task is not a WordPress change.');
  return { task: loaded.value, execution: loaded.value.execution };
}

/** The task in the API shape, re-read after a change. */
async function taskResponse(context: Context, taskId: string, extra: Record<string, unknown> = {}): Promise<Response> {
  const loaded = await context.deps.store.loadTask(context.project.id, taskId);
  if (!loaded.ok || !loaded.value) return unavailable('load the task');
  const { row, execution } = loaded.value;
  return jsonResponse({ task: { ...apiTaskRow(row), execution: executionView({ status: loaded.value.status,
    completion_source: loaded.value.completionSource }, execution, context.subject) }, ...extra });
}

type Site = { connection: ConnectionRecord; client: ConnectorClient };

/** The active connection with a supported SEO plugin, or a response explaining why there is none. */
async function site(context: Context): Promise<Site | Response> {
  const loaded = await context.deps.store.loadConnection(context.project.id);
  if (!loaded.ok) return unavailable('load the WordPress connection');
  const connection = loaded.value;
  if (!connection || connection.status !== 'active') return failure(409, 'WP_NOT_CONNECTED', 'WordPress is not connected.');
  if (!connection.seoPluginSupported) return failure(409, 'WP_NO_SEO_PLUGIN', 'No supported SEO plugin (Yoast SEO or Rank Math) is active on the site.');
  try {
    const client = await connectedClient(context, connection);
    return client ? { connection, client } : failure(409, 'WP_SECRET_UNREADABLE', 'The stored Application Password could not be read. Reconnect WordPress.');
  } catch {
    return failure(409, 'WP_SECRET_UNREADABLE', 'The stored Application Password could not be read. Reconnect WordPress.');
  }
}

/** A 401 from WordPress deletes the stored secret: the owner must reconnect. */
async function onAuthFailure(context: Context, code: string) {
  if (code === 'WP_AUTH') await context.deps.store.requireReauth(context.project.id, 'WP_AUTH');
}

type Current = { object: WpObject; value: string; hash: string; readAt: string };

/** The WordPress object of the task's page (stored once proposed, otherwise resolved) and the field's current value. */
async function readCurrent(context: Context, s: Site, loaded: Loaded): Promise<{ ok: true; value: Current } | { ok: false; response: Response; reason?: string }> {
  let object: WpObject | null = loaded.execution.wp_object_type && loaded.execution.wp_object_id
    ? { type: loaded.execution.wp_object_type, id: Number(loaded.execution.wp_object_id) } : null;
  if (!object) {
    if (!loaded.task.targetUrl) return { ok: false, response: failure(409, 'WP_PAGE_UNKNOWN', 'The task has no page address.'), reason: 'The task has no page address.' };
    const resolved = await s.client.resolve(loaded.task.targetUrl);
    if (!resolved.ok) {
      await onAuthFailure(context, resolved.error.code);
      return { ok: false, response: connectorFailure(resolved.error) };
    }
    if (!resolved.value.object) {
      const reason = resolved.value.reason ?? 'WordPress does not map this address to a single post or page.';
      return { ok: false, response: failure(422, 'WP_PAGE_UNSUPPORTED', reason), reason };
    }
    object = resolved.value.object;
  }
  const read = await s.client.readSeo(object, loaded.execution.field);
  if (!read.ok) {
    await onAuthFailure(context, read.error.code);
    return { ok: false, response: connectorFailure(read.error) };
  }
  return { ok: true, value: { object, value: read.value.value, hash: read.value.hash, readAt: new Date(context.deps.now()).toISOString() } };
}

async function warningsFor(context: Context, loaded: Loaded, value: string): Promise<ValueWarning[]> {
  const duplicates = await context.deps.store.duplicateCount(context.project.id, loaded.execution.field, value, loaded.task.pageKeyHex);
  return valueWarnings(loaded.execution.field, value, duplicates.ok ? duplicates.value : 0);
}

export async function preview(context: Context, taskId: string): Promise<Response> {
  const loaded = await loadExecutable(context, taskId);
  if (loaded instanceof Response) return loaded;
  const ex = loaded.execution;
  const proposedWarnings = ex.proposed_value ? await warningsFor(context, loaded, ex.proposed_value) : [];
  const wpObject = ex.wp_object_type && ex.wp_object_id ? { type: ex.wp_object_type, id: Number(ex.wp_object_id) } : null;
  const s = await site(context);
  if (s instanceof Response) {
    const body = await s.clone().json().catch(() => null) as { error?: { message?: string } } | null;
    return jsonResponse({ current: null, proposed: ex.proposed_value, warnings: proposedWarnings, wp_object: wpObject,
      unsupported_reason: body?.error?.message ?? 'WordPress is not connected.' });
  }
  const current = await readCurrent(context, s, loaded);
  if (!current.ok) {
    if (current.reason) {
      return jsonResponse({ current: null, proposed: ex.proposed_value, warnings: proposedWarnings, wp_object: wpObject, unsupported_reason: current.reason });
    }
    return current.response;
  }
  const changed = ex.before_hash !== null && current.value.hash !== ex.before_hash && ['awaiting_approval', 'approved', 'failed'].includes(loaded.task.status);
  const warnings = changed ? [{ code: 'CHANGED_SINCE_PROPOSAL', message: 'The value in WordPress changed since this proposal was made. Propose the value again before approving.' },
    ...proposedWarnings] : proposedWarnings;
  return jsonResponse({ current: { value: current.value.value, hash: current.value.hash, read_at: current.value.readAt }, proposed: ex.proposed_value,
    warnings, wp_object: current.value.object, unsupported_reason: null });
}

export async function propose(context: Context, taskId: string, proposed: string): Promise<Response> {
  const loaded = await loadExecutable(context, taskId);
  if (loaded instanceof Response) return loaded;
  const s = await site(context);
  if (s instanceof Response) return s;
  const current = await readCurrent(context, s, loaded);
  if (!current.ok) return current.response;
  const value = normalizeValue(proposed);
  const problem = valueProblem(loaded.execution.field, value, current.value.value);
  if (problem) return failure(422, 'VALUE_REFUSED', PROBLEM_MESSAGES[problem]);
  const warnings = await warningsFor(context, loaded, value);
  const saved = await context.deps.store.propose(taskId, context.project.id, context.subject, { connection_id: s.connection.id,
    object_type: current.value.object.type, object_id: current.value.object.id, before_value: current.value.value, before_hash: current.value.hash,
    proposed_value: value, warnings });
  if (!saved.ok) return databaseFailure(saved.code, 'save the proposed value');
  return taskResponse(context, taskId, { warnings });
}

export async function approve(context: Context, taskId: string, revision: number): Promise<Response> {
  const done = await context.deps.store.approve(taskId, context.project.id, revision, context.subject);
  return done.ok ? taskResponse(context, taskId) : databaseFailure(done.code, 'approve the task');
}

export async function reject(context: Context, taskId: string): Promise<Response> {
  const loaded = await loadExecutable(context, taskId);
  if (loaded instanceof Response) return loaded;
  const done = await context.deps.store.transition(taskId, context.project.id, 'rejected', context.subject);
  return done.ok ? taskResponse(context, taskId) : databaseFailure(done.code, 'reject the task');
}

async function queueWrite(context: Context, taskId: string, operationKey: string): Promise<Response | null> {
  try {
    await context.deps.sendEvent(wpWriteEvent({ operationKey, taskId, projectId: context.project.id }));
    return null;
  } catch {
    // Nothing was sent to WordPress: record the failure so the task does not stay "applying".
    await context.deps.store.finishWrite(operationKey, 'failed', { code: 'WP_QUEUE_FAILED', message: 'The change could not be queued; nothing was sent.' });
    return failure(503, 'WP_QUEUE_FAILED', 'The change could not be queued. Nothing was sent to WordPress; try again.');
  }
}

export async function apply(context: Context, taskId: string, revision: number): Promise<Response> {
  if (!context.deps.config().eventsConfigured) return failure(503, 'WP_NOT_CONFIGURED', 'Background jobs are not configured on this server.');
  const begun = await context.deps.store.begin(taskId, context.project.id, 'apply', revision, context.subject);
  if (!begun.ok) return databaseFailure(begun.code, 'start applying the change');
  const key = String((begun.value as { operation_key?: unknown }).operation_key ?? '');
  return (await queueWrite(context, taskId, key)) ?? taskResponse(context, taskId);
}

export async function rollback(context: Context, taskId: string): Promise<Response> {
  if (!context.deps.config().eventsConfigured) return failure(503, 'WP_NOT_CONFIGURED', 'Background jobs are not configured on this server.');
  const loaded = await loadExecutable(context, taskId);
  if (loaded instanceof Response) return loaded;
  const s = await site(context);
  if (s instanceof Response) return s;
  const current = await readCurrent(context, s, loaded);
  if (!current.ok) return current.response;
  // Restore only what Asimply wrote: a field edited since then is never overwritten.
  if (current.value.hash !== loaded.execution.applied_hash) {
    const refused = await context.deps.store.rollbackRefused(taskId, context.project.id, context.subject,
      { code: 'WP_ROLLBACK_REFUSED', expected_hash: loaded.execution.applied_hash, current_hash: current.value.hash });
    if (!refused.ok) return databaseFailure(refused.code, 'record the refused rollback');
    return failure(409, 'WP_ROLLBACK_REFUSED', 'The value was changed in WordPress after Asimply applied it, so it was not rolled back. Nothing was overwritten.');
  }
  const begun = await context.deps.store.begin(taskId, context.project.id, 'rollback', null, context.subject);
  if (!begun.ok) return databaseFailure(begun.code, 'start the rollback');
  const key = String((begun.value as { operation_key?: unknown }).operation_key ?? '');
  return (await queueWrite(context, taskId, key)) ?? taskResponse(context, taskId);
}

/** "Check again": re-reads the live page of an applied change, or reconciles an uncertain write. */
export async function verify(context: Context, taskId: string): Promise<Response> {
  const loaded = await loadExecutable(context, taskId);
  if (loaded instanceof Response) return loaded;
  const ex = loaded.execution;
  if (loaded.task.status === 'in_progress' && ex.operation_state === 'uncertain' && ex.operation_key) {
    return (await queueWrite(context, taskId, ex.operation_key)) ?? taskResponse(context, taskId);
  }
  if (loaded.task.status !== 'applied' || loaded.task.completionSource !== 'integration') {
    return failure(409, 'INVALID_TRANSITION', 'Only an applied change can be checked.');
  }
  if (ex.last_check_at && context.deps.now() - Date.parse(ex.last_check_at) < CHECK_INTERVAL_MS) {
    return failure(429, 'CHECK_TOO_SOON', 'The page was checked a few seconds ago. Wait a moment and try again.');
  }
  const siteUrl = siteUrlOf(context.project.normalizedUrl);
  if (!siteUrl) return failure(409, 'SITE_URL_UNSUPPORTED', 'The verified website address cannot be checked.');
  const config = context.deps.config();
  try {
    await checkOnce({ store: context.deps.store, importKey: () => context.deps.importKey(config.encryptionKey), transport: context.deps.transport(siteUrl, config.localTest),
      fetchPage: (url) => context.deps.fetchPage(url, config.localTest), now: context.deps.now }, { taskId, projectId: context.project.id, appliedAt: null,
      actor: context.subject, siteUrl });
  } catch {
    return unavailable('record the check');
  }
  return taskResponse(context, taskId);
}
