import robotsParser from 'robots-parser';
import { OutboundError } from '../outbound.ts';
import { CRAWL_LIMITS, CRAWLER_PRODUCT_TOKEN, type CrawlFetcher, PROVIDER_ROBOTS_TOKEN } from './config.ts';

// robots.txt (RFC 9309) on top of robots-parser, which does grouping, longest-match precedence,
// wildcards and percent-encoding. This wrapper adds what the library leaves to the caller:
// a BOM, per-origin scope, the agents that must all allow, crawl-delay policy and fail-closed
// fetch handling.

export type RobotsStatus = 'found' | 'not_found' | 'error';

export type RobotsPolicy = {
  origin: string;
  status: RobotsStatus;
  errorCode?: string;
  httpStatus?: number;
  /** At least 1 s; the strictest of the groups that apply. */
  crawlDelayMs: number;
  /** The file asks for more than 60 s between requests; the run must not shorten it. */
  crawlDelayExceeded: boolean;
  sitemaps: string[];
  /** The file as fetched (found only), kept so later steps evaluate the same rules. */
  body?: string;
  isAllowed: (url: string) => boolean;
};

export type RobotsSource = { policyFor: (url: string) => Promise<RobotsPolicy> };

// Our own fetches use AsimplyBot; Firecrawl fetches pages and applies FirecrawlAgent rules;
// "*" covers both. A URL is crawled only if every one of them allows it.
const AGENTS = [CRAWLER_PRODUCT_TOKEN, PROVIDER_ROBOTS_TOKEN, '*'];

function crawlDelay(seconds: Array<number | undefined>): number {
  const valid = seconds.filter((value): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0);
  return Math.max(CRAWL_LIMITS.minCrawlDelayMs, ...valid.map((value) => Math.ceil(value * 1000)));
}

export function parseRobotsPolicy(origin: string, text: string, httpStatus?: number): RobotsPolicy {
  const body = text.replace(/^﻿/, '');
  const robots = robotsParser(`${origin}/robots.txt`, body);
  const delayMs = crawlDelay(AGENTS.map((agent) => robots.getCrawlDelay(agent)));
  return {
    origin,
    status: 'found',
    httpStatus,
    crawlDelayMs: delayMs,
    crawlDelayExceeded: delayMs > CRAWL_LIMITS.maxCrawlDelayMs,
    sitemaps: robots.getSitemaps(),
    body,
    // robots-parser returns undefined for another origin; that is never allowed here.
    isAllowed: (url) => AGENTS.every((agent) => robots.isAllowed(url, agent) === true),
  };
}

export function unrestrictedPolicy(origin: string, httpStatus?: number): RobotsPolicy {
  return {
    origin, status: 'not_found', httpStatus, crawlDelayMs: CRAWL_LIMITS.minCrawlDelayMs, crawlDelayExceeded: false,
    sitemaps: [], isAllowed: (url) => new URL(url).origin === origin,
  };
}

export function failedPolicy(origin: string, errorCode: string, httpStatus?: number): RobotsPolicy {
  return {
    origin, status: 'error', errorCode, httpStatus, crawlDelayMs: CRAWL_LIMITS.minCrawlDelayMs,
    crawlDelayExceeded: false, sitemaps: [], isAllowed: () => false,
  };
}

/**
 * 2xx: parse. 404/410: no restrictions. Anything else (401, 403, 429, 5xx, timeouts, oversized
 * files, unsafe redirects) fails closed: nothing on that origin may be crawled.
 */
export async function fetchRobotsPolicy(origin: string, fetcher: CrawlFetcher): Promise<RobotsPolicy> {
  try {
    const response = await fetcher(`${origin}/robots.txt`, {
      maxBytes: CRAWL_LIMITS.robotsMaxBytes,
      maxRedirects: CRAWL_LIMITS.robotsMaxRedirects,
      timeoutMs: CRAWL_LIMITS.robotsTimeoutMs,
      accept: 'text/plain,*/*;q=0.1',
    });
    if (response.status >= 200 && response.status < 300) {
      return parseRobotsPolicy(origin, new TextDecoder().decode(response.body), response.status);
    }
    if (response.status === 404 || response.status === 410) return unrestrictedPolicy(origin, response.status);
    return failedPolicy(origin, 'ROBOTS_UNAVAILABLE', response.status);
  } catch (error) {
    return failedPolicy(origin, error instanceof OutboundError ? `ROBOTS_${error.code}` : 'ROBOTS_FETCH_FAILED');
  }
}

/** One robots.txt per origin, fetched once, for at most CRAWL_LIMITS.robotsMaxOrigins origins. */
export function createRobotsCache(
  fetcher: CrawlFetcher,
  preloaded: RobotsPolicy[] = [],
  onFetched: (policy: RobotsPolicy) => Promise<void> = async () => undefined,
): RobotsSource & { policies: () => RobotsPolicy[] } {
  const policies = new Map<string, Promise<RobotsPolicy>>(preloaded.map((policy) => [policy.origin, Promise.resolve(policy)]));
  const settled: RobotsPolicy[] = [...preloaded];
  return {
    policyFor: (url) => {
      const origin = new URL(url).origin;
      const known = policies.get(origin);
      if (known) return known;
      if (policies.size >= CRAWL_LIMITS.robotsMaxOrigins) return Promise.resolve(failedPolicy(origin, 'ROBOTS_ORIGIN_LIMIT'));
      const pending = fetchRobotsPolicy(origin, fetcher).then(async (policy) => {
        await onFetched(policy);
        settled.push(policy);
        return policy;
      });
      policies.set(origin, pending);
      return pending;
    },
    policies: () => [...settled],
  };
}
