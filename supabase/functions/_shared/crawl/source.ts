import { OutboundError } from '../outbound.ts';
import { decodeHtml } from './charset.ts';
import type { CrawlFetcher } from './config.ts';
import { RUN_LIMITS } from './limits.ts';

// The server's own response for a page (own pinned fetcher, verified host only): status,
// redirect chain, X-Robots-Tag, Link header and the source HTML for head comparison. The
// request counts against the site's crawl delay like the provider request that follows it.

export type SourceObservation =
  | { status: 'not_checked'; reason: string }
  | { status: 'unavailable'; reason: string }
  | {
    status: 'collected';
    httpStatus: number;
    finalUrl: string;
    redirectChain: Array<{ url: string; status: number }>;
    xRobotsTag: string | null;
    linkHeader: string | null;
    contentType: string | null;
    /** Source HTML for in-step comparison only; never stored or returned from a step. */
    html: string | null;
  };

export const SOURCE_LIMITS = {
  maxBytes: 2_000_000,
  maxRedirects: 5,
  timeoutMs: 15_000,
} as const;

export async function observeSource(url: string, fetcher: CrawlFetcher, crawlDelayMs: number): Promise<SourceObservation> {
  // The source and provider requests are spaced by the crawl delay inside one step. A longer delay
  // would not fit one Edge Function invocation, so the source is not checked rather than rushed.
  if (crawlDelayMs > RUN_LIMITS.inlineDelayMaxMs) return { status: 'not_checked', reason: 'crawl_delay' };
  try {
    const response = await fetcher(url, {
      maxBytes: SOURCE_LIMITS.maxBytes,
      maxRedirects: SOURCE_LIMITS.maxRedirects,
      timeoutMs: SOURCE_LIMITS.timeoutMs,
      accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
    });
    const contentType = response.headers.get('content-type');
    const isHtml = !contentType || /html/i.test(contentType);
    return {
      status: 'collected',
      httpStatus: response.status,
      finalUrl: response.finalUrl,
      redirectChain: response.redirectChain.slice(0, 10),
      xRobotsTag: response.headers.get('x-robots-tag')?.slice(0, 500) ?? null,
      linkHeader: response.headers.get('link')?.slice(0, 4000) ?? null,
      contentType: contentType?.slice(0, 200) ?? null,
      html: isHtml ? decodeHtml(response.body, contentType) : null,
    };
  } catch (error) {
    return { status: 'unavailable', reason: error instanceof OutboundError ? error.code : 'SOURCE_FETCH_FAILED' };
  }
}
