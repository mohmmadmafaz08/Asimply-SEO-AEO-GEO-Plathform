// Google OAuth and Search Console configuration (server-side only). Without a client id, client secret, redirect URI
// and encryption key the integration reports "not configured" and makes no network call.
//
// Endpoint overrides (GOOGLE_OAUTH_BASE_URL, GOOGLE_API_BASE_URL) exist for a local fake Google only: they are
// honoured only when the function runs against a local Supabase stack, so a copied variable cannot redirect tokens
// on a hosted project.

export const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';

export type GoogleEndpoints = {
  authorize: string;
  token: string;
  revoke: string;
  api: string;
  /** Search Console API v1 URL Inspection (index:inspect). */
  inspection: string;
};

export type GoogleConfig = {
  clientId: string;
  clientSecret: string;
  /** The single registered redirect URI (the app's callback route); never taken from a request. */
  redirectUri: string;
  encryptionKey: string;
  endpoints: GoogleEndpoints;
};

const LOCAL_HOSTS = new Set(['kong', 'localhost', '127.0.0.1', 'host.docker.internal']);

const PRODUCTION: GoogleEndpoints = {
  authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  revoke: 'https://oauth2.googleapis.com/revoke',
  api: 'https://www.googleapis.com/webmasters/v3',
  inspection: 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect',
};

function isLocal(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

function localOverride(value: string | undefined, supabaseUrl: string | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed || !isLocal(supabaseUrl) || !isLocal(trimmed)) return null;
  return trimmed.replace(/\/+$/, '');
}

export function googleEndpoints(env: (name: string) => string | undefined): GoogleEndpoints {
  const supabaseUrl = env('SUPABASE_URL');
  const oauth = localOverride(env('GOOGLE_OAUTH_BASE_URL'), supabaseUrl);
  const api = localOverride(env('GOOGLE_API_BASE_URL'), supabaseUrl);
  return {
    authorize: oauth ? `${oauth}/o/oauth2/v2/auth` : PRODUCTION.authorize,
    token: oauth ? `${oauth}/token` : PRODUCTION.token,
    revoke: oauth ? `${oauth}/revoke` : PRODUCTION.revoke,
    api: api ? `${api}/webmasters/v3` : PRODUCTION.api,
    inspection: api ? `${api}/v1/urlInspection/index:inspect` : PRODUCTION.inspection,
  };
}

/** The redirect URI must be https, or http on localhost for development. */
export function validRedirectUri(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.username || url.password || url.hash || url.search) return false;
    return url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname));
  } catch {
    return false;
  }
}

export function googleConfig(env: (name: string) => string | undefined): GoogleConfig | null {
  const clientId = env('GOOGLE_OAUTH_CLIENT_ID')?.trim();
  const clientSecret = env('GOOGLE_OAUTH_CLIENT_SECRET')?.trim();
  const redirectUri = env('GOOGLE_OAUTH_REDIRECT_URI')?.trim();
  const encryptionKey = env('INTEGRATION_ENCRYPTION_KEY')?.trim();
  if (!clientId || !clientSecret || !redirectUri || !encryptionKey || !validRedirectUri(redirectUri)) return null;
  return { clientId, clientSecret, redirectUri, encryptionKey, endpoints: googleEndpoints(env) };
}
