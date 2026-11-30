const DEFAULT_FIRECRAWL_URL = 'https://api.firecrawl.dev';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', 'host.docker.internal']);

/**
 * The Firecrawl API base URL. FIRECRAWL_API_URL is for local integration tests against a fake
 * provider: it must be https, or plain http on a local host only. Production leaves it unset.
 */
export function firecrawlBaseUrl(configured: string | undefined): string {
  const value = configured?.trim();
  if (!value) return DEFAULT_FIRECRAWL_URL;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('FIRECRAWL_API_URL is not a valid URL');
  }
  const localHttp = url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname);
  if ((url.protocol !== 'https:' && !localHttp) || url.username || url.password || url.search || url.hash) {
    throw new Error('FIRECRAWL_API_URL must be https (http is allowed only for a local fake provider)');
  }
  return url.origin + url.pathname.replace(/\/+$/, '');
}
