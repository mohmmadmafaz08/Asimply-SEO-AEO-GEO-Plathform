// status, connect, test and disconnect. Connecting stores nothing unless every connection check passes (a missing
// SEO plugin keeps the connection, with manual tasks). The Application Password is encrypted before it is stored,
// decrypted only in memory, and never returned, logged or put in an error.
import { type Check, connectionChecks, connectionUsable, seoPluginState, siteUrlOf } from '../_shared/wordpress/checks.ts';
import { type ConnectorClient, type ConnectorStatus, createConnectorClient, type WpResult } from '../_shared/wordpress/client.ts';
import { decryptWpSecret, encryptWpSecret } from '../_shared/wordpress/secret.ts';
import type { ConnectionRecord } from '../_shared/wordpress/records.ts';
import { toPgBytea } from '../_shared/seo/token-crypto.ts';
import { databaseFailure, failure, jsonResponse, unavailable } from './responses.ts';
import type { Context } from './types.ts';

export const REVOKE_INSTRUCTIONS = 'To revoke access in WordPress as well, sign in as the Asimply user (or an administrator), open Users → Profile → '
  + 'Application Passwords and revoke the password named "Asimply". Deactivating the Asimply Connector plugin also stops all access.';

export function connectionJson(connection: ConnectionRecord | null) {
  return connection && { status: connection.status, site_url: connection.siteUrl, connector_version: connection.connectorVersion,
    wp_version: connection.wpVersion, seo_plugin: connection.seoPlugin, seo_plugin_version: connection.seoPluginVersion,
    seo_plugin_supported: connection.seoPluginSupported, checks: connection.checks, last_checked_at: connection.lastCheckedAt,
    connected_at: connection.connectedAt, last_error_code: connection.lastErrorCode };
}


function payloadOf(siteUrl: string, username: string | null, status: ConnectorStatus | null, checks: Check[]): Record<string, unknown> {
  const seo = status ? seoPluginState(status) : null;
  return { site_url: siteUrl, ...(username ? { username } : {}), ...(status ? {
    connector_version: status.connector_version.match(/^\d{1,3}\.\d{1,3}\.\d{1,3}$/) ? status.connector_version : null,
    wp_version: status.wp_version.slice(0, 32), seo_plugin: seo?.seoPlugin, seo_plugin_version: seo?.version?.slice(0, 32) ?? null,
    seo_plugin_supported: seo?.supported ?? false,
    capabilities: { roles: status.user.roles.slice(0, 10), ...status.user.capabilities },
  } : {}), checks };
}

async function loadConnection(context: Context) {
  return context.deps.store.loadConnection(context.project.id);
}

export async function connectedClient(context: Context, connection: ConnectionRecord): Promise<ConnectorClient | null> {
  const config = context.deps.config();
  if (!connection.ciphertext || !connection.nonce || !connection.keyVersion || !connection.username) return null;
  const key = await context.deps.importKey(config.encryptionKey);
  const password = await decryptWpSecret(key, { ciphertext: connection.ciphertext, nonce: connection.nonce, keyVersion: connection.keyVersion },
    connection.id, context.project.id);
  return createConnectorClient(context.deps.transport(connection.siteUrl, config.localTest),
    { siteUrl: connection.siteUrl, username: connection.username, password });
}

export async function status(context: Context): Promise<Response> {
  const config = context.deps.config();
  let reason: string | null = null;
  try {
    await context.deps.importKey(config.encryptionKey);
  } catch {
    reason = 'Credential encryption (INTEGRATION_ENCRYPTION_KEY) is not configured on this server.';
  }
  if (!reason && !config.eventsConfigured) reason = 'Background jobs (Inngest) are not configured on this server, so changes cannot be applied.';
  const [connection, limits] = await Promise.all([loadConnection(context), context.deps.store.limits(context.project.id)]);
  if (!connection.ok || !limits.ok) return unavailable('load the WordPress connection');
  return jsonResponse({ configured: reason === null, not_configured_reason: reason, connection: connectionJson(connection.value), limits: limits.value });
}

export async function connect(context: Context, username: string, password: string): Promise<Response> {
  const config = context.deps.config();
  if (context.project.verificationStatus !== 'verified' || context.project.archived) {
    return failure(409, 'PROJECT_NOT_VERIFIED', 'Verify the website before connecting WordPress.');
  }
  const siteUrl = siteUrlOf(context.project.normalizedUrl);
  if (!siteUrl) return failure(409, 'SITE_URL_UNSUPPORTED', 'The verified website address cannot be used for a WordPress connection.');
  let key: CryptoKey;
  try {
    key = await context.deps.importKey(config.encryptionKey);
  } catch {
    return failure(503, 'WP_NOT_CONFIGURED', 'Credential encryption is not configured on this server.');
  }
  const existing = await loadConnection(context);
  if (!existing.ok) return unavailable('load the WordPress connection');
  const httpsOk = siteUrl.startsWith('https://') || config.localTest;
  const result: WpResult<ConnectorStatus> | null = httpsOk
    ? await createConnectorClient(context.deps.transport(siteUrl, config.localTest), { siteUrl, username, password }).status()
    : null;
  const checks = connectionChecks({ siteUrl, projectUrl: context.project.normalizedUrl, httpAllowed: config.localTest, status: result });
  context.deps.log('wordpress_connect_checked', { project_id: context.project.id, usable: connectionUsable(checks),
    failing: checks.find((check) => !check.ok)?.id ?? 'none' });
  if (!result?.ok || !connectionUsable(checks)) {
    return jsonResponse({ connected: false, connection: connectionJson(existing.value), checks });
  }
  const connectionId = existing.value?.id ?? context.deps.newId();
  const sealed = await encryptWpSecret(key, password, connectionId, context.project.id);
  const saved = await context.deps.store.saveConnection(context.project.id, connectionId, context.subject, payloadOf(siteUrl, username, result.value, checks),
    { ciphertext: toPgBytea(sealed.ciphertext), nonce: toPgBytea(sealed.nonce), keyVersion: sealed.keyVersion });
  if (!saved.ok) return databaseFailure(saved.code, 'save the WordPress connection');
  const reloaded = await loadConnection(context);
  return jsonResponse({ connected: true, connection: reloaded.ok ? connectionJson(reloaded.value) : null, checks });
}

export async function test(context: Context): Promise<Response> {
  const config = context.deps.config();
  const loaded = await loadConnection(context);
  if (!loaded.ok) return unavailable('load the WordPress connection');
  const connection = loaded.value;
  if (!connection || connection.status !== 'active') return failure(409, 'WP_NOT_CONNECTED', 'WordPress is not connected. Connect it first.');
  let client: ConnectorClient | null;
  try {
    client = await connectedClient(context, connection);
  } catch {
    client = null;
  }
  if (!client) return failure(409, 'WP_SECRET_UNREADABLE', 'The stored Application Password could not be read. Reconnect WordPress.');
  const result = await client.status();
  const checks = connectionChecks({ siteUrl: connection.siteUrl, projectUrl: context.project.normalizedUrl, httpAllowed: config.localTest, status: result });
  const usable = result.ok && connectionUsable(checks);
  if (!result.ok && result.error.code === 'WP_AUTH') {
    await context.deps.store.requireReauth(context.project.id, 'WP_AUTH');
  } else {
    const failing = checks.find((check) => !check.ok && check.id !== 'seo_plugin');
    const saved = await context.deps.store.connectionChecked(context.project.id, context.subject,
      payloadOf(connection.siteUrl, null, result.ok ? result.value : null, checks), usable ? null : result.ok ? 'WP_CHECK_FAILED' : result.error.code);
    if (!saved.ok) return databaseFailure(saved.code, 'record the connection test');
    if (failing) context.deps.log('wordpress_test_failed', { project_id: context.project.id, check: failing.id });
  }
  const reloaded = await loadConnection(context);
  return jsonResponse({ connected: usable, connection: reloaded.ok ? connectionJson(reloaded.value) : null, checks });
}

export async function disconnect(context: Context): Promise<Response> {
  const done = await context.deps.store.disconnect(context.project.id, context.subject);
  if (!done.ok) return databaseFailure(done.code, 'disconnect WordPress');
  return jsonResponse({ disconnected: true, revoke_instructions: REVOKE_INSTRUCTIONS });
}
