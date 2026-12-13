import type { Tone } from '@/src/components/shared/Dot';
import type { WpCheck, WpConnection, WpConnectResult, WpLimits, WpStatus } from '@/src/lib/api/wordpressSchemas';

// What the WordPress connection can do, from the server's answer only. "Connected" needs an active connection whose
// stored checks all passed and a supported SEO plugin; anything else names the failing check, verbatim.

export type WpKind = 'not_configured' | 'not_connected' | 'reauth' | 'connector_missing' | 'connector_outdated' | 'no_seo_plugin' | 'check_failed' | 'connected';
export type WpView = { kind: WpKind; label: string; tone: Tone; detail: string; failing: WpCheck | null };

export const CHECK_LABELS: Record<string, string> = {
  https: 'HTTPS',
  domain: 'Same site as the verified domain',
  reachable: 'Site reachable',
  auth: 'Application Password accepted',
  connector: 'Asimply Connector installed',
  connector_version: 'Connector version supported',
  capability: 'User can edit posts and pages',
  seo_plugin: 'Supported SEO plugin (Yoast SEO or Rank Math)',
};
export const checkLabel = (id: string) => CHECK_LABELS[id] ?? id.replace(/_/g, ' ');

export const SEO_PLUGIN_LABELS: Record<NonNullable<WpConnection['seo_plugin']>, string> = { yoast: 'Yoast SEO', rank_math: 'Rank Math', none: 'None' };

const NO_SEO_PLUGIN = 'Yoast SEO or Rank Math is needed for Asimply to change SEO titles and meta descriptions. Until then, these tasks stay manual.';

/** The view of a check list (a stored connection or a connect/test answer). */
function fromChecks(checks: WpCheck[], connection: WpConnection | null): WpView {
  const failing = checks.find((check) => !check.ok) ?? null;
  if (failing?.id === 'connector') return { kind: 'connector_missing', label: 'Connector missing', tone: 'critical', detail: failing.message, failing };
  if (failing?.id === 'connector_version') return { kind: 'connector_outdated', label: 'Connector version not supported', tone: 'critical', detail: failing.message, failing };
  if (failing?.id === 'seo_plugin') return { kind: 'no_seo_plugin', label: 'No supported SEO plugin', tone: 'medium', detail: failing.message, failing };
  if (failing) return { kind: 'check_failed', label: 'Connection check failed', tone: 'critical', detail: failing.message, failing };
  if (connection && (connection.seo_plugin === 'none' || connection.seo_plugin_supported === false)) {
    return { kind: 'no_seo_plugin', label: 'No supported SEO plugin', tone: 'medium', detail: NO_SEO_PLUGIN, failing: null };
  }
  return { kind: 'connected', label: 'Connected', tone: 'success', detail: 'Approved SEO titles and meta descriptions can be applied to this site.', failing: null };
}

export function connectionView(status: WpStatus): WpView {
  if (!status.configured) {
    return { kind: 'not_configured', label: 'Not configured on this server', tone: 'neutral', failing: null,
      detail: status.not_configured_reason ?? 'WordPress connections are not configured on this server.' };
  }
  const connection = status.connection;
  if (!connection || connection.status === 'disconnected') {
    return { kind: 'not_connected', label: 'Not connected', tone: 'neutral', failing: null,
      detail: 'Connect the WordPress site to apply approved SEO titles and meta descriptions.' };
  }
  if (connection.status === 'reauth_required') {
    const failing = connection.checks.find((check) => !check.ok) ?? null;
    return { kind: 'reauth', label: 'Needs reconnect', tone: 'critical', failing,
      detail: failing?.message ?? 'WordPress refused the stored Application Password, so it was deleted. Connect again with a new one.' };
  }
  return fromChecks(connection.checks, connection);
}

/** The view of a connect or test answer: connected only when the server says so. */
export function resultView(result: WpConnectResult): WpView {
  const view = fromChecks(result.checks, result.connection);
  if (result.connected) return view;
  return view.kind === 'connected' ? { kind: 'check_failed', label: 'Not connected', tone: 'critical', detail: 'The server did not accept the connection.', failing: null } : view;
}

export const isConnected = (status: WpStatus | undefined) => (status ? connectionView(status).kind === 'connected' : false);

export function limitsText(limits: WpLimits): string {
  return `Writes today: ${limits.writes_used} of ${limits.writes_per_day} · Rollbacks today: ${limits.rollbacks_used} of ${limits.rollbacks_per_day}`;
}
