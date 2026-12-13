// The connection checks of a WordPress site (M6 §3, §11.3). Every check is evaluated on the server from what the
// connector reported; the UI shows the messages verbatim. A site is connected only when every check except
// seo_plugin passes; without a supported SEO plugin the connection is kept, and its tasks stay manual.
import type { ConnectorStatus, WpError, WpResult } from './client.ts';

export type CheckId = 'https' | 'domain' | 'reachable' | 'auth' | 'connector' | 'connector_version' | 'capability' | 'seo_plugin';
export type Check = { id: CheckId; ok: boolean; message: string };

export const CONNECTOR_VERSIONS = { min: [1, 0, 0], belowMajor: 2 } as const;
/** Supported SEO plugin versions: the connector writes their documented post meta keys. */
export const SEO_PLUGIN_SUPPORT = {
  yoast: { name: 'Yoast SEO', min: [20, 0, 0], belowMajor: 100 },
  rank_math: { name: 'Rank Math', min: [1, 0, 100], belowMajor: 2 },
} as const;

function parseVersion(value: string | null): number[] | null {
  const match = value?.match(/^(\d{1,4})\.(\d{1,4})(?:\.(\d{1,4}))?/);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)] : null;
}

export function versionSupported(value: string | null, range: { min: readonly number[]; belowMajor: number }): boolean {
  const parsed = parseVersion(value);
  if (!parsed || parsed[0] >= range.belowMajor) return false;
  for (let index = 0; index < 3; index += 1) {
    if (parsed[index] !== range.min[index]) return parsed[index] > range.min[index];
  }
  return true;
}

const stripWww = (host: string) => host.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');

/** Same site: the same host (ignoring "www.") and port. */
export function sameSite(a: string, b: string): boolean {
  try {
    const left = new URL(a);
    const right = new URL(b);
    return stripWww(left.hostname) === stripWww(right.hostname) && left.port === right.port;
  } catch {
    return false;
  }
}

export type SeoPluginState = { seoPlugin: 'yoast' | 'rank_math' | 'none'; version: string | null; supported: boolean };

export function seoPluginState(status: ConnectorStatus): SeoPluginState {
  if (status.seo_plugin === 'yoast' || status.seo_plugin === 'rank_math') {
    return { seoPlugin: status.seo_plugin, version: status.seo_plugin_version,
      supported: versionSupported(status.seo_plugin_version, SEO_PLUGIN_SUPPORT[status.seo_plugin]) && status.seo_plugin_output !== false };
  }
  return { seoPlugin: 'none', version: null, supported: false };
}

function seoPluginCheck(status: ConnectorStatus): Check {
  const state = seoPluginState(status);
  if (status.seo_plugin === 'both') {
    return { id: 'seo_plugin', ok: false, message: 'Yoast SEO and Rank Math are both active. Keep one of them active so Asimply knows which settings to change.' };
  }
  if (state.seoPlugin === 'none') {
    return { id: 'seo_plugin', ok: false, message: 'Neither Yoast SEO nor Rank Math is active. SEO title and meta description tasks stay manual until one is.' };
  }
  const support = SEO_PLUGIN_SUPPORT[state.seoPlugin];
  if (status.seo_plugin_output === false) {
    return { id: 'seo_plugin', ok: false, message: `${support.name} is active but prints no SEO tags on public pages yet. Complete or skip its setup `
      + 'wizard in WordPress, then test the connection again. Until then the tasks stay manual.' };
  }
  return state.supported
    ? { id: 'seo_plugin', ok: true, message: `${support.name} ${state.version ?? ''} is active and supported.`.replace(/\s+/g, ' ') }
    : { id: 'seo_plugin', ok: false, message: `${support.name} ${state.version ?? '(version unknown)'} is not a supported version. Update it, or the tasks stay manual.` };
}

function capabilityCheck(status: ConnectorStatus): Check {
  const caps = status.user.capabilities;
  if (caps.manage_options) {
    return { id: 'capability', ok: false, message: 'This user is an administrator. Create a separate user with the Editor role for Asimply and use its Application Password.' };
  }
  const editor = caps.edit_posts && caps.edit_pages && caps.edit_others_posts && caps.edit_others_pages && caps.edit_published_posts
    && caps.edit_published_pages;
  return editor
    ? { id: 'capability', ok: true, message: 'The user can edit posts and pages (Editor role) and cannot change plugins or settings.' }
    : { id: 'capability', ok: false, message: 'The user cannot edit all posts and pages. Give the Asimply user the Editor role.' };
}

const pending = (id: CheckId, message = 'Not checked: an earlier check failed.'): Check => ({ id, ok: false, message });

function failedRequestChecks(error: WpError): Check[] {
  const reached: Check = { id: 'reachable', ok: true, message: 'The site answered.' };
  switch (error.code) {
    case 'WP_AUTH':
      return [reached, { id: 'auth', ok: false, message: 'WordPress did not accept the username and Application Password. Check both, or create a new Application Password.' }];
    case 'WP_CONNECTOR_MISSING':
      return [reached, { id: 'auth', ok: true, message: 'Not refused by WordPress.' },
        { id: 'connector', ok: false, message: 'The Asimply Connector did not answer at /wp-json/asimply/v1/. Install and activate the plugin, and check that the WordPress REST API is not blocked.' }];
    case 'WP_FORBIDDEN':
      return [reached, { id: 'auth', ok: false, message: 'WordPress refused the request for this user. Use a user with the Editor role.' }];
    case 'WP_REDIRECT':
      return [{ id: 'reachable', ok: false, message: 'The site redirected the request. Use the address the site really serves (for example with or without "www."), over HTTPS.' }];
    default:
      return [{ id: 'reachable', ok: false, message: `${error.message} (${error.code})` }];
  }
}

/** All eight checks, in order. Checks after a failed one are reported as not checked. */
export function connectionChecks(input: { siteUrl: string; projectUrl: string; httpAllowed: boolean; status: WpResult<ConnectorStatus> | null }): Check[] {
  const https = input.siteUrl.startsWith('https://') || input.httpAllowed;
  const checks: Check[] = [https ? { id: 'https', ok: true, message: input.siteUrl.startsWith('https://') ? 'The site uses HTTPS.' : 'Plain HTTP is allowed for the local test environment only.' }
    : { id: 'https', ok: false, message: 'The site must use HTTPS: Application Passwords are sent with every request.' }];
  const order: CheckId[] = ['domain', 'reachable', 'auth', 'connector', 'connector_version', 'capability', 'seo_plugin'];
  if (!https || !input.status) return [...checks, ...order.map((id) => pending(id))];
  if (!input.status.ok) {
    const failed = failedRequestChecks(input.status.error);
    const seen = new Set(failed.map((check) => check.id));
    return [...checks, { id: 'domain', ok: true, message: 'The site address is the project’s verified domain.' }, ...failed,
      ...order.filter((id) => id !== 'domain' && !seen.has(id)).map((id) => pending(id))];
  }
  const status = input.status.value;
  const domainOk = sameSite(status.home_url, input.projectUrl);
  checks.push(domainOk ? { id: 'domain', ok: true, message: 'WordPress reports the project’s verified domain as its address.' }
    : { id: 'domain', ok: false, message: 'WordPress reports a different site address than the project’s verified domain.' });
  checks.push({ id: 'reachable', ok: true, message: 'The site answered.' }, { id: 'auth', ok: true, message: 'WordPress accepted the Application Password.' },
    { id: 'connector', ok: true, message: `The Asimply Connector ${status.connector_version} answered.` });
  const versionOk = versionSupported(status.connector_version, CONNECTOR_VERSIONS);
  checks.push(versionOk ? { id: 'connector_version', ok: true, message: 'The connector version is supported.' }
    : { id: 'connector_version', ok: false, message: `Connector ${status.connector_version} is not supported. Install version 1.x of the Asimply Connector.` });
  checks.push(capabilityCheck(status), seoPluginCheck(status));
  return checks;
}

/** Connected: every check except the SEO plugin passed (without one, the connection works and tasks stay manual). */
export const connectionUsable = (checks: Check[]) => checks.every((check) => check.ok || check.id === 'seo_plugin');

const SITE_URL = /^https?:\/\/[a-z0-9.-]+(:[0-9]{1,5})?\/$/;

/** The site origin of the project's verified URL, in the form wp_connections stores. */
export function siteUrlOf(normalizedUrl: string): string | null {
  try {
    const url = new URL(normalizedUrl);
    const site = `${url.protocol}//${url.host.toLowerCase()}/`;
    return SITE_URL.test(site) ? site : null;
  } catch {
    return null;
  }
}