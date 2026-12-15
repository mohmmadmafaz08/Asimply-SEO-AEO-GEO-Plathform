import { CRAWLER_PRODUCT_TOKEN } from '../crawl/config.ts';

// Competitor crawling: the one approved exception to "crawl only domains the organization has verified". Every limit of
// that exception lives here. Competitor domains are public third-party sites: only their homepage and a few pages their
// own sitemaps list are read, one request at a time, slowly, over the same pinned SSRF-safe client as everything else.
// Nothing here marks a domain verified or grants any write capability.

/** Stored with every competitor snapshot; bump it whenever selection, limits or extraction rules change. */
export const COMPETITOR_CRAWLER_VERSION = 'competitor-v3';

/** Enforced again by the database in the storage step. */
export const MAX_COMPETITORS_PER_PROJECT = 5;

/** The homepage plus at most 10 sitemap-discovered pages. */
export const MAX_PAGES_PER_COMPETITOR = 11;
export const MAX_SITEMAP_PAGES_PER_COMPETITOR = MAX_PAGES_PER_COMPETITOR - 1;

/** Pages read in one durable step: an Edge Function may use about two seconds of CPU, and one large page can cost most of one. */
export const PAGES_PER_STEP = 1;

export const COMPETITOR_LIMITS = {
  /** Every request to the competitor (robots.txt, sitemaps, pages and each redirect hop) counts. */
  maxRequests: 30,
  /** Wall-clock budget for one competitor, pauses between steps included; no request starts unless its full timeout still fits. */
  maxTotalMs: 90_000,
  /** One request, connection to last byte. */
  requestTimeoutMs: 10_000,
  /** At least this long between the end of one request and the start of the next (robots.txt may ask for more). */
  minDelayMs: 1_000,
  /** Redirect hops followed for a page or sitemap; each hop is its own spaced, re-validated request. */
  maxRedirects: 3,
  /** robots.txt keeps the RFC 9309 minimum of five hops (it is requested with that value). */
  maxRedirectsCeiling: 5,
  maxPageBytes: 2_000_000,
  /** robots.txt keeps its own 500 KiB request size (crawl/config.ts); sitemaps are capped lower than for own sites. */
  maxSitemapBytes: 5 * 1024 * 1024,
  maxSitemapFiles: 3,
  maxSitemapIndexDepth: 2,
  /** Sitemap locations read before selection (selection keeps at most MAX_SITEMAP_PAGES_PER_COMPETITOR). */
  maxSitemapUrls: 5_000,
  /** Sitemap requests start only while CRAWL_LIMITS.sitemapTimeoutMs still fits in this window. */
  sitemapPhaseMs: 40_000,
  /** Sitemap page addresses kept in a snapshot, to notice new pages later (a longer list is not compared). */
  maxListedPages: 300,
  /** robots.txt-disallowed candidates recorded in a snapshot (the crawl moves on to the next candidate). */
  maxRecordedSkips: 10,
} as const;

/**
 * The robots.txt product token is the site crawler's (robots.ts evaluates AsimplyBot, FirecrawlAgent and "*", all of
 * which must allow), so a site that blocks AsimplyBot blocks competitor reads too. The information page must be
 * published before any live competitor run.
 */
export const COMPETITOR_CRAWLER_INFO_URL = 'https://asimply.ai/bot';
export const COMPETITOR_USER_AGENT = `${CRAWLER_PRODUCT_TOKEN}/1.0 (+${COMPETITOR_CRAWLER_INFO_URL})`;
