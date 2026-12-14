// Algorithm update actions (M8): an on-demand impact assessment over the data already collected (no Google request),
// and the team's decision on a recovery recommendation. Both need an owner, admin or editor (checked by the handler,
// and for decisions again in SQL). Nothing here changes a website.
import type { ProjectContext } from './access.ts';
import { failure, jsonResponse } from './responses.ts';

/** One manual assessment per project every 2 minutes, claimed atomically in SQL (seo_impact_reserve). */
export const ASSESS_MIN_INTERVAL_SECONDS = 120;

export async function assessUpdatesAction(context: ProjectContext): Promise<Response> {
  const projectId = context.project.id;
  const reservation = await context.deps.reserveAssessment(projectId, ASSESS_MIN_INTERVAL_SECONDS);
  if (!reservation.ok) return failure(503, 'ASSESSMENT_FAILED', 'The impact could not be assessed. Try again shortly.');
  if (!reservation.value.reserved || !reservation.value.token) {
    return failure(429, 'ASSESSMENT_RECENTLY_RUN', 'The impact was assessed less than two minutes ago.');
  }
  try {
    const summary = await context.deps.assessUpdates(projectId);
    context.deps.log?.('seo.updates.assessed', { project_id: projectId, assessed: summary.assessed, stored: summary.stored, stale: summary.stale });
    return jsonResponse({ success: true, assessment: summary });
  } catch {
    await context.deps.releaseAssessment(projectId, reservation.value.token).catch(() => undefined);
    return failure(503, 'ASSESSMENT_FAILED', 'The impact could not be assessed. Try again shortly.');
  }
}

const ITEM_ERRORS: Record<string, [number, string, string]> = {
  MS001: [403, 'FORBIDDEN', 'An owner, admin or editor role is required.'],
  P0002: [404, 'NOT_FOUND', 'This recovery recommendation does not exist for the project.'],
  RC001: [409, 'TASK_EXISTS', 'A task already exists for this recommendation; change it in the Action Plan.'],
  '22023': [400, 'INVALID_REQUEST', 'The values are not valid.'],
};

export async function recoveryItemAction(context: ProjectContext,
  input: { updateId: string; key: string; status: 'open' | 'dismissed'; actionText?: string; note?: string }): Promise<Response> {
  const saved = await context.deps.saveRecoveryItem(context.project.id, input, context.subject);
  if (!saved.ok) {
    const [status, error, message] = (saved.code && ITEM_ERRORS[saved.code]) || [503, 'SAVE_FAILED', 'The decision could not be saved. Try again shortly.'];
    return failure(status, error, message);
  }
  return jsonResponse({ success: true, status: input.status });
}
