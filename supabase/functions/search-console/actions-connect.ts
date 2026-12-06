// Connecting Search Console: start the Google authorization, complete it (callback), list properties, select one.
import { exchangeCodeSafely } from './exchange.ts';
import { type ActionContext, authorizeProject, EDITOR_ROLES, type ProjectContext, usableConnection, withAccessToken } from './access.ts';
import { startSync } from './actions-manage.ts';
import { failure, jsonResponse } from './responses.ts';
import type { SelectedProperty } from './types.ts';
import { randomToken, sha256Bytes, authorizationUrl } from '../_shared/seo/google/oauth.ts';
import { evaluateProperties, expectedProperty, type PermissionLevel } from '../_shared/seo/property-match.ts';

export const STATE_TTL_MS = 10 * 60_000;

export async function startAction(context: ProjectContext): Promise<Response> {
  const { project, deps, config } = context;
  if (project.archived) return failure(409, 'PROJECT_ARCHIVED', 'Restore this project before connecting Search Console.');
  if (project.verificationStatus !== 'verified') {
    return failure(409, 'WEBSITE_NOT_VERIFIED', 'Verify website ownership before connecting Search Console.');
  }
  const state = randomToken(32);
  const verifier = randomToken(48);
  const saved = await deps.saveState({
    projectId: project.id, organizationId: project.organizationId, userId: context.subject, stateHash: await sha256Bytes(state),
    codeVerifier: verifier, redirectUri: config.redirectUri, expiresAt: new Date(deps.now() + STATE_TTL_MS).toISOString(),
  });
  if (!saved.ok) return failure(503, 'OAUTH_START_FAILED', 'The Google authorization could not be started. Try again shortly.');
  return jsonResponse({ success: true, authorizationUrl: await authorizationUrl(config, state, verifier) });
}

export async function callbackAction(context: ActionContext, code: string, state: string): Promise<Response> {
  const { deps, config } = context;
  const consumed = await deps.consumeState(await sha256Bytes(state), context.subject);
  if (!consumed.ok) return failure(503, 'OAUTH_CALLBACK_FAILED', 'The Google authorization could not be completed. Try again.');
  if (consumed.value.status === 'expired') {
    return failure(400, 'OAUTH_STATE_EXPIRED', 'The Google authorization took too long. Start connecting again.');
  }
  if (consumed.value.status !== 'ok') {
    return failure(400, 'OAUTH_STATE_INVALID', 'This Google authorization is not valid for your session. Start connecting again.');
  }
  const pending = consumed.value;
  // Membership and role are checked again: they may have changed while the user was at Google.
  const access = await authorizeProject(deps, pending.projectId, context.subject, EDITOR_ROLES);
  if (!access.ok) return access.response;
  const projectContext: ProjectContext = { ...context, project: access.project, role: access.role };

  const exchanged = await exchangeCodeSafely(projectContext, code, pending.codeVerifier, pending.redirectUri);
  if (!exchanged.ok) return exchanged.response;
  const { accessToken, previousProperty } = exchanged;

  if (previousProperty) {
    // Reconnecting: keep the previous property when the new authorization still has access to it.
    try {
      const property = evaluateProperties(await deps.listSites(config, accessToken), access.project.normalizedUrl)
        .find((item) => item.siteUrl === previousProperty && item.selectable);
      if (property) {
        const selected = await deps.selectProperty(access.project.id, toSelected(property));
        if (selected.ok) {
          const sync = await startSync(deps, access.project.id, context.subject, selected.value.changed ? 'initial' : 'manual');
          return jsonResponse({ success: true, projectId: access.project.id, status: 'active', syncStarted: sync.ok });
        }
      }
    } catch {
      deps.log?.('gsc.reconnect.property_check_failed', { project_id: access.project.id });
    }
  }
  return jsonResponse({ success: true, projectId: access.project.id, status: 'authorized' });
}

function toSelected(property: { siteUrl: string; type: 'domain' | 'url_prefix'; permissionLevel: string }): SelectedProperty {
  return { url: property.siteUrl, type: property.type, permissionLevel: property.permissionLevel as PermissionLevel };
}

export async function propertiesAction(context: ProjectContext): Promise<Response> {
  const usable = await usableConnection(context);
  if (!usable.ok) return usable.response;
  return withAccessToken(context, usable.connection, async (accessToken) => {
    const properties = evaluateProperties(await context.deps.listSites(context.config, accessToken), context.project.normalizedUrl);
    return jsonResponse({ success: true, selected: usable.connection.propertyUrl, expected: expectedProperty(context.project.normalizedUrl),
      properties: properties.slice(0, 200) });
  });
}

export async function selectAction(context: ProjectContext, siteUrl: string): Promise<Response> {
  const usable = await usableConnection(context);
  if (!usable.ok) return usable.response;
  return withAccessToken(context, usable.connection, async (accessToken) => {
    const property = evaluateProperties(await context.deps.listSites(context.config, accessToken), context.project.normalizedUrl)
      .find((item) => item.siteUrl === siteUrl);
    if (!property) return failure(404, 'PROPERTY_NOT_FOUND', 'The Google account has no access to this Search Console property.');
    if (!property.selectable) return failure(409, 'PROPERTY_NOT_SELECTABLE', property.note);
    const selected = await context.deps.selectProperty(context.project.id, toSelected(property));
    if (!selected.ok) return failure(503, 'PROPERTY_SELECT_FAILED', 'The property could not be saved. Try again shortly.');
    const sync = await startSync(context.deps, context.project.id, context.subject, selected.value.changed ? 'initial' : 'manual');
    return jsonResponse({
      success: true, status: 'active', propertyChanged: selected.value.changed,
      sync: sync.ok ? { runId: sync.runId, created: sync.created } : { error: { code: sync.code, message: sync.message } },
    });
  });
}
