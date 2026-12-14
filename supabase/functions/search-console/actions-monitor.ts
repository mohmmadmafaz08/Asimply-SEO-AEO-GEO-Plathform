// Monitoring actions: schedule and thresholds, alert status, and an on-demand re-evaluation of the rules on the data
// already collected (no Google request). All need an owner, admin or editor (checked by the handler and again in SQL).
import type { MonitoringOverrides } from '../_shared/seo/monitoring/thresholds.ts';
import type { ProjectContext } from './access.ts';
import { failure, jsonResponse } from './responses.ts';

export type Frequency = 'daily' | 'every_3_days' | 'weekly';
export type EventStatus = 'new' | 'investigating' | 'resolved' | 'ignored';

/**
 * One manual evaluation per project every 2 minutes (each evaluation is a few database reads). Claimed atomically in
 * SQL (seo_monitoring_reserve), so simultaneous requests cannot all pass; a reservation left by a crash expires.
 */
export const EVALUATE_MIN_INTERVAL_SECONDS = 120;

const WRITE_ERRORS: Record<string, [number, string, string]> = {
  MS001: [403, 'FORBIDDEN', 'An owner, admin or editor role is required.'],
  P0002: [404, 'NOT_FOUND', 'This alert does not exist in the project.'],
  '22023': [400, 'INVALID_REQUEST', 'The values are not valid.'],
};

function mapped(code: string | null | undefined, fallback: [number, string, string]): Response {
  const [status, error, message] = (code && WRITE_ERRORS[code]) || fallback;
  return failure(status, error, message);
}

export async function monitoringSettingsAction(context: ProjectContext,
  input: { enabled: boolean; frequency: Frequency; thresholds: MonitoringOverrides }): Promise<Response> {
  const saved = await context.deps.saveMonitoring(context.project.id, input, context.subject);
  if (!saved.ok) return mapped(saved.code, [503, 'SETTINGS_SAVE_FAILED', 'The monitoring settings could not be saved. Try again shortly.']);
  context.deps.log?.('seo.monitoring.saved', { project_id: context.project.id, enabled: input.enabled, frequency: input.frequency });
  return jsonResponse({ success: true, ...input });
}

export async function eventStatusAction(context: ProjectContext, eventId: string, status: EventStatus, note: string | undefined): Promise<Response> {
  const saved = await context.deps.setEventStatus(context.project.id, eventId, status, context.subject, note ?? null);
  if (!saved.ok) return mapped(saved.code, [503, 'STATUS_SAVE_FAILED', 'The alert status could not be saved. Try again shortly.']);
  context.deps.log?.('seo.event.status', { project_id: context.project.id, status, changed: saved.value.changed });
  return jsonResponse({ success: true, status, changed: saved.value.changed });
}

export async function evaluateMonitoringAction(context: ProjectContext): Promise<Response> {
  const projectId = context.project.id;
  const reservation = await context.deps.reserveEvaluation(projectId, EVALUATE_MIN_INTERVAL_SECONDS);
  if (!reservation.ok) return failure(503, 'MONITORING_FAILED', 'Monitoring could not be evaluated. Try again shortly.');
  if (!reservation.value.reserved || !reservation.value.token) {
    return failure(429, 'MONITORING_RECENTLY_EVALUATED', 'Monitoring was evaluated less than two minutes ago.');
  }
  try {
    const summary = await context.deps.evaluateMonitoring(projectId);
    return jsonResponse({ success: true, monitoring: summary });
  } catch {
    // Give the interval back so the person can retry at once; if this fails too, the reservation expires.
    await context.deps.releaseEvaluation(projectId, reservation.value.token).catch(() => undefined);
    return failure(503, 'MONITORING_FAILED', 'Monitoring could not be evaluated. Try again shortly.');
  }
}
