// Synchronization, disconnect and insight refresh actions.
import { DATA_DELETE_ROLES, type ProjectContext, storedRefreshToken } from './access.ts';
import { failure, jsonResponse } from './responses.ts';
import type { SearchConsoleDeps } from './types.ts';

export const INSIGHTS_MIN_INTERVAL_MS = 60_000;

export type SyncStart =
  | { ok: true; runId: string; created: boolean; dispatched: boolean }
  | { ok: false; status: number; code: string; message: string };

const SYNC_ERRORS: Record<string, [number, string, string]> = {
  SC001: [409, 'GSC_NOT_CONNECTED', 'Search Console is not connected with a selected property.'],
  SL001: [429, 'SYNC_LIMIT_REACHED', 'The synchronization limit is reached (12 per project in 24 hours). Try again later.'],
};

/** Creates (or reuses) the project's synchronization run and sends its event. A failed send ends a new run. */
export async function startSync(deps: SearchConsoleDeps, projectId: string, subject: string, trigger: 'initial' | 'manual'): Promise<SyncStart> {
  if (!deps.eventsConfigured()) {
    return { ok: false, status: 503, code: 'SYNC_NOT_CONFIGURED', message: 'Background synchronization is not configured on this server.' };
  }
  const created = await deps.createSyncRun(projectId, subject, trigger);
  if (!created.ok) {
    const mapped = created.code ? SYNC_ERRORS[created.code] : undefined;
    return mapped ? { ok: false, status: mapped[0], code: mapped[1], message: mapped[2] }
      : { ok: false, status: 503, code: 'SYNC_START_FAILED', message: 'The synchronization could not be started. Try again shortly.' };
  }
  const { runId } = created.value;
  try {
    // Re-sending an existing run's event is safe: the event id is the run id, so Inngest deduplicates it.
    await deps.dispatchSync(runId, projectId);
    deps.log?.('gsc.sync.dispatched', { run_id: runId, created: created.value.created });
    return { ok: true, runId, created: created.value.created, dispatched: true };
  } catch {
    if (created.value.created) await deps.failSyncRun(runId, 'DISPATCH_FAILED', 'The synchronization could not be queued. Try again.');
    deps.log?.('gsc.sync.dispatch_failed', { run_id: runId });
    return created.value.created
      ? { ok: false, status: 503, code: 'SYNC_START_FAILED', message: 'The synchronization could not be queued. Try again shortly.' }
      : { ok: true, runId, created: false, dispatched: false };
  }
}

export async function syncAction(context: ProjectContext): Promise<Response> {
  const started = await startSync(context.deps, context.project.id, context.subject, 'manual');
  if (!started.ok) return failure(started.status, started.code, started.message);
  return jsonResponse({ success: true, sync: { runId: started.runId, created: started.created } }, started.created ? 202 : 200);
}

export async function disconnectAction(context: ProjectContext, deleteData: boolean): Promise<Response> {
  if (deleteData && !DATA_DELETE_ROLES.includes(context.role)) {
    return failure(403, 'INSUFFICIENT_PROJECT_PERMISSION', 'Only an owner or admin can delete collected Search Console data.');
  }
  const loaded = await context.deps.loadConnection(context.project.id);
  if (!loaded.ok) return failure(503, 'CONNECTION_LOOKUP_FAILED', 'Could not load the Search Console connection.');
  if (!loaded.value) return failure(409, 'GSC_NOT_CONNECTED', 'Search Console is not connected for this project.');
  let revoked = false;
  if (loaded.value.ciphertext) {
    // Best effort: the stored token is deleted below whether or not Google confirms the revocation.
    try {
      revoked = await context.deps.revokeToken(context.config, await storedRefreshToken(context, loaded.value));
    } catch {
      revoked = false;
    }
  }
  const result = await context.deps.disconnect(context.project.id, deleteData);
  if (!result.ok) return failure(503, 'DISCONNECT_FAILED', 'Search Console could not be disconnected. Try again shortly.');
  context.deps.log?.('gsc.disconnected', { project_id: context.project.id, data_deleted: deleteData, revoked });
  if (deleteData) {
    try {
      await context.deps.refreshInsights(context.project.id);
    } catch {
      context.deps.log?.('gsc.insights.refresh_failed', { project_id: context.project.id });
    }
  }
  return jsonResponse({ success: true, status: 'disconnected', dataDeleted: deleteData, revokedAtGoogle: revoked });
}

export async function refreshInsightsAction(context: ProjectContext): Promise<Response> {
  const last = await context.deps.lastInsightsAt(context.project.id);
  if (last && context.deps.now() - Date.parse(last) < INSIGHTS_MIN_INTERVAL_MS) {
    return failure(429, 'INSIGHTS_RECENTLY_REFRESHED', 'Insights were refreshed less than a minute ago.');
  }
  try {
    const summary = await context.deps.refreshInsights(context.project.id);
    return jsonResponse({ success: true, insights: summary as Record<string, unknown> });
  } catch {
    return failure(503, 'INSIGHTS_FAILED', 'The insights could not be refreshed. Try again shortly.');
  }
}
