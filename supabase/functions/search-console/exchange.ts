// Exchanging the authorization code and storing the refresh token, encrypted (AES-256-GCM, bound to the connection
// and project). The code, tokens and verifier never leave this module except the short-lived access token, which the
// callback uses once to check the previous property.
import type { ProjectContext } from './access.ts';
import { errorResponse, failure } from './responses.ts';
import { grantedSearchConsole } from '../_shared/seo/google/oauth.ts';
import { encryptToken, tokenContext } from '../_shared/seo/token-crypto.ts';

type Exchanged = { ok: true; accessToken: string; previousProperty: string | null } | { ok: false; response: Response };

export async function exchangeCodeSafely(context: ProjectContext, code: string, verifier: string, redirectUri: string): Promise<Exchanged> {
  const { deps, config, project } = context;
  let tokens;
  try {
    tokens = await deps.exchangeCode(config, code, verifier, redirectUri);
  } catch (error) {
    deps.log?.('gsc.oauth.exchange_failed', { project_id: project.id });
    return { ok: false, response: errorResponse(error) };
  }
  if (!grantedSearchConsole(tokens.scope)) {
    await deps.revokeToken(config, tokens.refresh_token ?? tokens.access_token);
    return { ok: false, response: failure(400, 'GSC_SCOPE_NOT_GRANTED', 'Search Console access was not granted. Connect again and allow access.') };
  }
  if (!tokens.refresh_token) {
    await deps.revokeToken(config, tokens.access_token);
    return { ok: false, response: failure(400, 'GOOGLE_NO_REFRESH_TOKEN',
      'Google did not grant offline access. Remove Asimply’s access in your Google account settings, then connect again.') };
  }

  const existing = await deps.loadConnection(project.id);
  if (!existing.ok) return { ok: false, response: failure(503, 'CONNECTION_LOOKUP_FAILED', 'Could not load the Search Console connection.') };
  const connectionId = existing.value?.id ?? crypto.randomUUID();
  try {
    const sealed = await encryptToken(await deps.importKey(config), tokens.refresh_token, tokenContext(connectionId, project.id));
    const saved = await deps.saveAuthorization({ connectionId, projectId: project.id, organizationId: project.organizationId,
      subject: context.subject, scope: (tokens.scope ?? '').slice(0, 500), ...sealed });
    if (!saved.ok) throw new Error('save failed');
  } catch (error) {
    await deps.revokeToken(config, tokens.refresh_token);
    deps.log?.('gsc.oauth.store_failed', { project_id: project.id });
    return { ok: false, response: error instanceof Error && error.message === 'save failed'
      ? failure(503, 'OAUTH_CALLBACK_FAILED', 'The Google authorization could not be saved. Try again.') : errorResponse(error) };
  }
  deps.log?.('gsc.oauth.connected', { project_id: project.id, reconnect: Boolean(existing.value) });
  return { ok: true, accessToken: tokens.access_token, previousProperty: existing.value?.propertyUrl ?? null };
}
