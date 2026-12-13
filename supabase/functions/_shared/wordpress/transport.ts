// Deno-only adapters from the SSRF-safe outbound code to the connector client and the verification fetcher. Both
// are restricted to the connection's own site. WORDPRESS_LOCAL_TEST=local (honoured only with a local Supabase stack,
// like ANALYSIS_SITE_SCOPE) allows plain HTTP and private Docker addresses for the local WordPress test environment.
import { fetchVerifiedRequest, fetchVerifiedText, OutboundError } from '../outbound.ts';
import { siteScopeEnabled } from '../start-analysis.ts';
import { sameSite } from './checks.ts';
import { CONNECTOR_PATH, type WpTransport, WpTransportError } from './client.ts';
import type { PageFetcher } from './verify.ts';

export function wpLocalTestEnabled(env: (name: string) => string | undefined): boolean {
  return siteScopeEnabled(env('WORDPRESS_LOCAL_TEST'), env('SUPABASE_URL'));
}

function onSite(siteUrl: string, localTest: boolean) {
  return (url: URL) => {
    if (!sameSite(url.toString(), siteUrl)) throw new OutboundError('UNSAFE_DESTINATION', 'Only the connected site may be requested');
    if (url.protocol !== 'https:' && !localTest) throw new OutboundError('UNSAFE_DESTINATION', 'Only HTTPS is allowed');
  };
}

function transportError(error: unknown): WpTransportError {
  if (!(error instanceof OutboundError)) return new WpTransportError('WP_UNREACHABLE', 'The request failed', true);
  const code = error.code === 'WEBSITE_TIMEOUT' ? 'WP_TIMEOUT'
    : ['UNSAFE_DESTINATION', 'INVALID_WEBSITE_URL', 'REQUEST_REFUSED'].includes(error.code) ? 'WP_UNSAFE_DESTINATION'
    : ['INVALID_HTTP_RESPONSE', 'RESPONSE_TOO_LARGE'].includes(error.code) ? 'WP_INVALID_RESPONSE' : 'WP_UNREACHABLE';
  return new WpTransportError(code, error.message, error.requestSent);
}

export function createWpTransport(siteUrl: string, localTest: boolean): WpTransport {
  return async (url, request) => {
    try {
      const response = await fetchVerifiedRequest(url, { method: request.method, authorization: request.authorization, json: request.json,
        pathPrefix: CONNECTOR_PATH, validateUrl: onSite(siteUrl, localTest), allowPrivateAddresses: localTest, timeoutMs: 15_000,
        maxBytes: 256 * 1024, userAgent: 'Asimply-WordPress/1.0' });
      return { status: response.status, body: response.body };
    } catch (error) {
      throw transportError(error);
    }
  };
}

export function createPageFetcher(siteUrl: string, localTest: boolean): PageFetcher {
  return async (url) => {
    const page = await fetchVerifiedText(url, { validateUrl: onSite(siteUrl, localTest), allowPrivateAddresses: localTest, timeoutMs: 15_000,
      maxBytes: 2 * 1024 * 1024, userAgent: 'Asimply-Verification/1.0' });
    return { status: page.status, contentType: page.contentType, text: page.text };
  };
}
