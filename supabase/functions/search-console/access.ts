// Server-side project authorization and the shared action context of the search-console function.
import type { GoogleConfig } from '../_shared/seo/google/config.ts';
import { decryptToken, fromPgBytea, tokenContext } from '../_shared/seo/token-crypto.ts';
import { errorResponse, failure, needsReauthorization } from './responses.ts';
import type { ConnectionRecord, ProjectRecord, Role, SearchConsoleDeps } from './types.ts';

export const EDITOR_ROLES: Role[] = ['owner', 'admin', 'editor'];
export const DATA_DELETE_ROLES: Role[] = ['owner', 'admin'];

export type ActionContext = { deps: SearchConsoleDeps; config: GoogleConfig; subject: string };
export type ProjectContext = ActionContext & { project: ProjectRecord; role: Role };

type Authorized = { ok: true; project: ProjectRecord; role: Role } | { ok: false; response: Response };

/** Loads the project and the caller's role. No such project and not a member look the same (404). */
export async function authorizeProject(deps: SearchConsoleDeps, id: string, subject: string, allowed: Role[]): Promise<Authorized> {
  const project = await deps.loadProject(id);
  if (!project.ok) return { ok: false, response: failure(503, 'PROJECT_LOOKUP_FAILED', 'Could not load the website project.') };
  const role = project.value ? await deps.loadRole(project.value.organizationId, subject) : { ok: true as const, value: null };
  if (!role.ok) return { ok: false, response: failure(503, 'MEMBERSHIP_LOOKUP_FAILED', 'Could not validate project membership.') };
  if (!project.value || !role.value) return { ok: false, response: failure(404, 'PROJECT_NOT_FOUND', 'Project not found or access denied.') };
  if (!allowed.includes(role.value)) {
    return { ok: false, response: failure(403, 'INSUFFICIENT_PROJECT_PERMISSION', 'An owner, admin or editor role is required.') };
  }
  return { ok: true, project: project.value, role: role.value };
}

/** The project's connection while it holds a usable authorization (authorized or active). */
export async function usableConnection(context: ProjectContext): Promise<{ ok: true; connection: ConnectionRecord } | { ok: false; response: Response }> {
  const loaded = await context.deps.loadConnection(context.project.id);
  if (!loaded.ok) return { ok: false, response: failure(503, 'CONNECTION_LOOKUP_FAILED', 'Could not load the Search Console connection.') };
  const connection = loaded.value;
  if (!connection || connection.status === 'disconnected') {
    return { ok: false, response: failure(409, 'GSC_NOT_CONNECTED', 'Search Console is not connected for this project.') };
  }
  if (connection.status === 'reauth_required' || !connection.ciphertext || !connection.nonce || connection.keyVersion === null) {
    return { ok: false, response: failure(409, 'GSC_REAUTH_REQUIRED', 'Google no longer accepts the authorization. Reconnect Search Console.') };
  }
  return { ok: true, connection };
}

/** Decrypts the stored refresh token. Never returned to the caller or logged. */
export async function storedRefreshToken(context: ProjectContext, connection: ConnectionRecord): Promise<string> {
  return decryptToken(await context.deps.importKey(context.config), {
    ciphertext: fromPgBytea(connection.ciphertext ?? ''), nonce: fromPgBytea(connection.nonce ?? ''), keyVersion: connection.keyVersion ?? 0,
  }, tokenContext(connection.id, context.project.id));
}

/** Runs a Google call with a fresh access token; an unusable authorization moves the connection to reauth_required. */
export async function withAccessToken(context: ProjectContext, connection: ConnectionRecord,
  call: (accessToken: string) => Promise<Response>): Promise<Response> {
  try {
    const accessToken = await context.deps.refreshAccessToken(context.config, await storedRefreshToken(context, connection));
    return await call(accessToken);
  } catch (error) {
    if (needsReauthorization(error)) await context.deps.requireReauthorization(context.project.id, 'GOOGLE_AUTH_REVOKED');
    return errorResponse(error);
  }
}
