import { OutboundError } from '../outbound.ts';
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

/** A TextDecoder for a charset label, or null when the runtime does not know the label. */
function decoderFor(label: string | null | undefined): TextDecoder | null {
  if (!label) return null;
  try {
    return new TextDecoder(label.trim().replace(/^["']|["']$/g, ''));
  } catch {
    return null;
  }
}

/**
 * Decodes source HTML in the order browsers use (simplified WHATWG encoding sniffing): a byte order
 * mark, then the Content-Type charset, then a <meta charset> or http-equiv declaration in the first
 * 1,024 bytes, then UTF-8. Unknown labels fall through to the next step.
 */
export function decodeHtml(body: Uint8Array, contentType: string | null): string {
  if (body[0] === 0xef && body[1] === 0xbb && body[2] === 0xbf) return new TextDecoder('utf-8').decode(body);
  if ((body[0] === 0xfe && body[1] === 0xff) || (body[0] === 0xff && body[1] === 0xfe)) {
    return new TextDecoder(body[0] === 0xfe ? 'utf-16be' : 'utf-16le').decode(body);
  }
  const fromHeader = decoderFor(/;\s*charset\s*=\s*([^;\s]+)/i.exec(contentType ?? '')?.[1]);
  if (fromHeader) return fromHeader.decode(body);
  // The prescan reads ASCII-compatible bytes only, so a latin1 view of the prefix is exact for it.
  const prefix = String.fromCharCode(...body.subarray(0, 1024));
  const declared = /<meta[^>]+charset\s*=\s*["']?\s*([A-Za-z0-9_.:-]+)/i.exec(prefix)?.[1];
  const fromMeta = decoderFor(declared);
  // A page cannot declare itself UTF-16 in a meta tag that was readable as ASCII (spec rule).
  if (fromMeta && !fromMeta.encoding.startsWith('utf-16')) return fromMeta.decode(body);
  return new TextDecoder('utf-8').decode(body);
}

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
