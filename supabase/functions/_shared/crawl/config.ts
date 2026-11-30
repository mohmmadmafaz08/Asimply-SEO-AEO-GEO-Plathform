import type { VerifiedResponse } from '../outbound.ts';

/** robots.txt product token. Groups for this token, FirecrawlAgent and "*" all apply (see robots.ts). */
export const CRAWLER_PRODUCT_TOKEN = 'AsimplyBot';
/**
 * Firecrawl's documented robots.txt token (docs.firecrawl.dev/advanced-scraping-guide, "Whitelisting
 * Firecrawl"). Firecrawl fetches the pages, so a site's rules for it must be honoured too.
 */
export const PROVIDER_ROBOTS_TOKEN = 'FirecrawlAgent';
export const CRAWLER_USER_AGENT = `${CRAWLER_PRODUCT_TOKEN}/1.0`;

export const CRAWL_LIMITS = {
  maxUrlLength: 2048,
  /** RFC 9309 asks parsers to read at least 500 KiB; a larger file fails closed. */
  robotsMaxBytes: 500 * 1024,
  /** RFC 9309: follow at least five redirects for robots.txt. */
  robotsMaxRedirects: 5,
  robotsTimeoutMs: 10_000,
  /** Distinct origins (scheme, host, port) whose robots.txt one run may fetch. */
  robotsMaxOrigins: 4,
  minCrawlDelayMs: 1_000,
  /** Matches analysis_crawl_configs.crawl_delay_ms; longer delays are flagged, never shortened. */
  maxCrawlDelayMs: 60_000,
  sitemapMaxFiles: 10,
  /** robots.txt -> index -> sitemap. A deeper index is not followed. */
  sitemapMaxIndexDepth: 2,
  sitemapMaxUrls: 50_000,
  /** Applies to the downloaded bytes and, separately, to the decompressed XML. */
  sitemapMaxBytes: 10 * 1024 * 1024,
  sitemapMaxRedirects: 3,
  sitemapTimeoutMs: 20_000,
} as const;

export type CrawlRequest = {
  maxBytes: number;
  maxRedirects: number;
  timeoutMs: number;
  accept: string;
};

/** Fetches one URL through the pinned, scope-checked outbound client (or a test fake). */
export type CrawlFetcher = (url: string, request: CrawlRequest) => Promise<VerifiedResponse>;
