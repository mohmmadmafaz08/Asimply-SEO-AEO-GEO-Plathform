// DataForSEO configuration (M5). Server-only: credentials come from function environment variables and never reach
// the browser or logs. Without DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD the integration is "not configured".
const PRODUCTION = 'https://api.dataforseo.com/v3';
const SANDBOX = 'https://sandbox.dataforseo.com/v3';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', 'host.docker.internal']);

export type DataForSeoConfig =
  | { configured: false }
  | { configured: true; baseUrl: string; authorization: string; sandbox: boolean };

/**
 * DATAFORSEO_API_URL: unset → production; `sandbox` → the free sandbox (dummy data, same response structure);
 * otherwise https, or plain http on a local host only (fake provider for integration tests).
 */
export function dataForSeoBaseUrl(configured: string | undefined): string {
  const value = configured?.trim();
  if (!value) return PRODUCTION;
  if (value === 'sandbox') return SANDBOX;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('DATAFORSEO_API_URL is not a valid URL');
  }
  const localHttp = url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname);
  if ((url.protocol !== 'https:' && !localHttp) || url.username || url.password || url.search || url.hash) {
    throw new Error('DATAFORSEO_API_URL must be https, `sandbox`, or http on a local host');
  }
  return url.origin + url.pathname.replace(/\/+$/, '');
}

export function dataForSeoConfig(env: (name: string) => string | undefined): DataForSeoConfig {
  const login = env('DATAFORSEO_LOGIN')?.trim();
  const password = env('DATAFORSEO_PASSWORD')?.trim();
  if (!login || !password) return { configured: false };
  const baseUrl = dataForSeoBaseUrl(env('DATAFORSEO_API_URL'));
  return { configured: true, baseUrl, authorization: `Basic ${btoa(`${login}:${password}`)}`, sandbox: baseUrl === SANDBOX };
}
