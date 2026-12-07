// URL inspection and evidence-threshold settings. Both need an owner, admin or editor (checked by the handler).
import { GSC_SCOPE } from '../_shared/seo/google/config.ts';
import { GoogleApiError } from '../_shared/seo/google/http.ts';
import { urlInProperty } from '../_shared/seo/google/url-inspection.ts';
import type { ThresholdOverrides } from '../_shared/seo/insights/thresholds.ts';
import { type ProjectContext, usableConnection, withAccessToken } from './access.ts';
import { failure, jsonResponse } from './responses.ts';

/** Scopes that allow URL Inspection: the read-only scope the app requests, or the full Search Console scope. */
const INSPECTION_SCOPES = new Set([GSC_SCOPE, 'https://www.googleapis.com/auth/webmasters']);

export function scopeAllowsInspection(granted: string | null): boolean {
  return (granted ?? '').split(/\s+/).some((scope) => INSPECTION_SCOPES.has(scope));
}

const RESERVE_ERRORS: Record<string, [number, string, string]> = {
  IQ001: [429, 'INSPECTION_LIMIT_REACHED', 'The URL inspection limit is reached (100 per project in 24 hours). Try again later.'],
  SC001: [409, 'GSC_NOT_CONNECTED', 'Search Console is not connected with a selected property.'],
};

export async function inspectAction(context: ProjectContext, pageKey: string, force: boolean): Promise<Response> {
  const { deps, project } = context;
  const usable = await usableConnection(context);
  if (!usable.ok) return usable.response;
  const connection = usable.connection;
  const property = connection.propertyUrl;
  if (connection.status !== 'active' || !property) return failure(409, 'GSC_NO_PROPERTY', 'Select a Search Console property first.');
  if (!scopeAllowsInspection(connection.scope)) {
    return failure(409, 'GSC_SCOPE_INSUFFICIENT', 'The stored Google authorization does not allow URL inspection. Reconnect Search Console.');
  }
  const resolved = await deps.resolvePageUrl(project.id, pageKey);
  if (!resolved.ok) return failure(503, 'PAGE_LOOKUP_FAILED', 'Could not load the page.');
  if (!resolved.value) return failure(404, 'PAGE_NOT_FOUND', 'This page is not part of the project’s Search Console data or latest audit.');
  const pageUrl = resolved.value;
  if (!urlInProperty(pageUrl, property)) {
    return failure(409, 'URL_NOT_IN_PROPERTY', 'This page is not part of the selected Search Console property.');
  }
  const reserved = await deps.reserveInspection(project.id, pageKey, force);
  if (!reserved.ok) {
    const mapped = reserved.code ? RESERVE_ERRORS[reserved.code] : undefined;
    return mapped ? failure(mapped[0], mapped[1], mapped[2]) : failure(503, 'INSPECTION_FAILED', 'The URL inspection could not be started.');
  }
  if (!reserved.value.reserved) return jsonResponse({ success: true, cached: true, inspectedAt: reserved.value.inspectedAt });

  return withAccessToken(context, connection, async (accessToken) => {
    let result;
    try {
      result = await deps.inspectUrl(context.config, accessToken, property, pageUrl);
    } catch (error) {
      await deps.inspectionFailed(project.id, pageKey, error instanceof GoogleApiError ? error.code : 'INSPECTION_FAILED');
      throw error;
    }
    const stored = await deps.storeInspection(project.id, pageKey, context.subject, result);
    if (!stored.ok) return failure(503, 'INSPECTION_SAVE_FAILED', 'The inspection result could not be saved.');
    deps.log?.('gsc.url_inspected', { project_id: project.id, verdict: result.verdict ?? 'none' });
    return jsonResponse({ success: true, cached: false, verdict: result.verdict });
  });
}

export async function settingsAction(context: ProjectContext, thresholds: ThresholdOverrides): Promise<Response> {
  const saved = await context.deps.saveSettings(context.project.id, thresholds, context.subject);
  if (!saved.ok) return failure(503, 'SETTINGS_SAVE_FAILED', 'The thresholds could not be saved. Try again shortly.');
  context.deps.log?.('seo.settings.saved', { project_id: context.project.id, overrides: Object.keys(thresholds).length });
  return jsonResponse({ success: true, thresholds });
}
