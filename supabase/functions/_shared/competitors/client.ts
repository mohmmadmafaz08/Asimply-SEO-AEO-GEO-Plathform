import type { CrawlScope } from '../crawl/scope.ts';
import { fetchVerified, OutboundError, type OutboundTransport } from '../outbound.ts';
import type { HopFetcher } from './fetch.ts';
import { COMPETITOR_USER_AGENT } from './limits.ts';

// The production hop fetcher: the same pinned, SSRF-safe client as every other outbound request (DNS resolved, every
// address public, connection to the validated IP, TLS checked against the hostname, size and time capped), with the
// competitor user agent, no cookies and no credentials. Every URL must stay within the competitor's allowed hosts on a
// default port. A redirect is reported, never followed: the follower (fetch.ts) requests the next hop after the delay.

class RedirectStop extends Error {
  constructor(readonly location: string) {
    super('Redirect reported, not followed');
    this.name = 'RedirectStop';
  }
}

export function createCompetitorHopFetcher(scope: CrawlScope, options: { transport?: OutboundTransport } = {}): HopFetcher {
  return async (url, request) => {
    let status = 0;
    let checks = 0;
    try {
      const response = await fetchVerified(url, {
        transport: options.transport,
        timeoutMs: request.timeoutMs,
        maxBytes: request.maxBytes,
        accept: request.accept,
        userAgent: COMPETITOR_USER_AGENT,
        // One redirect is allowed only so that its target reaches validateUrl (after the client's own same-site
        // check), which stops there before any lookup or connection.
        maxRedirects: 1,
        onDiagnostic: (event, details) => {
          if (event === 'http_response_received') status = Number(details.status);
        },
        validateUrl: (target) => {
          checks += 1;
          scope.assertFetchable(target);
          if (checks > 1) throw new RedirectStop(target.href);
        },
      });
      return { kind: 'response', status: response.status, headers: response.headers, body: response.body };
    } catch (error) {
      if (error instanceof RedirectStop) return { kind: 'redirect', status, location: error.location };
      if (error instanceof OutboundError && error.code === 'UNSAFE_DESTINATION' && status >= 300 && status < 400) {
        return { kind: 'offsite_redirect', status };
      }
      throw error;
    }
  };
}
