import type { CrawlFetcher, CrawlRequest } from '../crawl/config.ts';
import type { CrawlScope } from '../crawl/scope.ts';
import { OutboundError } from '../outbound.ts';
import type { RequestGate } from './gate.ts';
import { COMPETITOR_LIMITS } from './limits.ts';

// Redirects are followed here, one hop per request, so every hop waits out the delay, counts against the budget, is
// kept to the competitor's own host and its www/apex counterpart, and (for pages) is checked against robots.txt before
// it is requested. The hop fetcher itself never follows a redirect.

export type HopRequest = { maxBytes: number; timeoutMs: number; accept: string };

export type HopResult =
  | { kind: 'response'; status: number; headers: Headers; body: Uint8Array }
  | { kind: 'redirect'; status: number; location: string }
  /** The outbound client refused the redirect target itself (another domain): it was never contacted. */
  | { kind: 'offsite_redirect'; status: number };

/** One request, no redirect followed: the pinned outbound client in production (client.ts), a fake in tests. */
export type HopFetcher = (url: string, request: HopRequest) => Promise<HopResult>;

export type Followed =
  | { kind: 'response'; finalUrl: string; status: number; headers: Headers; body: Uint8Array; chain: Array<{ url: string; status: number }> }
  | { kind: 'robots_disallowed'; url: string; errorCode: string | null }
  | { kind: 'redirected_offsite'; status: number }
  | { kind: 'redirect_loop' }
  | { kind: 'redirect_limit' };

export type RobotsCheck = (url: string) => Promise<{ allowed: boolean; errorCode: string | null }>;

/** Throws OutboundError (network, size, time, unsafe address) or CompetitorLimitError (budget); returns the rest. */
export type Follower = (url: string, request: CrawlRequest, robots?: RobotsCheck) => Promise<Followed>;

const withoutFragment = (url: string) => url.replace(/#.*$/, '');

function inScope(scope: CrawlScope, url: URL): boolean {
  try {
    scope.assertFetchable(url);
    return true;
  } catch {
    return false;
  }
}

export function createFollower(input: { hop: HopFetcher; gate: RequestGate; scope: CrawlScope }): Follower {
  return async (start, request, robots) => {
    const maxRedirects = Math.min(request.maxRedirects, COMPETITOR_LIMITS.maxRedirectsCeiling);
    const chain: Array<{ url: string; status: number }> = [];
    const visited = new Set<string>();
    let url = withoutFragment(start);
    if (!inScope(input.scope, new URL(url))) return { kind: 'redirected_offsite', status: 0 };
    for (let hops = 0; ; hops += 1) {
      visited.add(url);
      if (robots) {
        const decision = await robots(url);
        if (!decision.allowed) return { kind: 'robots_disallowed', url, errorCode: decision.errorCode };
      }
      const result = await input.gate.run((timeoutMs) => input.hop(url, {
        maxBytes: Math.min(request.maxBytes, COMPETITOR_LIMITS.maxSitemapBytes),
        timeoutMs: Math.min(request.timeoutMs, timeoutMs),
        accept: request.accept,
      }));
      if (result.kind === 'response') {
        return { kind: 'response', finalUrl: url, status: result.status, headers: result.headers, body: result.body, chain };
      }
      if (result.kind === 'offsite_redirect') return { kind: 'redirected_offsite', status: result.status };
      chain.push({ url, status: result.status });
      let next: URL;
      try {
        next = new URL(result.location, url);
      } catch {
        return { kind: 'redirected_offsite', status: result.status };
      }
      if (!inScope(input.scope, next)) return { kind: 'redirected_offsite', status: result.status };
      const nextUrl = withoutFragment(next.href);
      if (visited.has(nextUrl)) return { kind: 'redirect_loop' };
      if (hops >= maxRedirects) return { kind: 'redirect_limit' };
      url = nextUrl;
    }
  };
}

/** The CrawlFetcher contract of robots.ts and sitemap-discovery.ts on top of the follower (no robots check). */
export function toCrawlFetcher(follow: Follower): CrawlFetcher {
  return async (url, request) => {
    const result = await follow(url, request);
    if (result.kind === 'response') {
      return { status: result.status, finalUrl: result.finalUrl, headers: result.headers, body: result.body, redirectChain: result.chain };
    }
    if (result.kind === 'redirect_loop') throw new OutboundError('REDIRECT_LOOP', 'The website redirects in a loop');
    if (result.kind === 'redirect_limit') throw new OutboundError('TOO_MANY_REDIRECTS', 'The website redirected too many times');
    throw new OutboundError('UNSAFE_DESTINATION', 'The website redirected to a different domain');
  };
}
