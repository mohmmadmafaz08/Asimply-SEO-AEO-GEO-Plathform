import { OutboundError } from '../outbound.ts';
import { CRAWL_LIMITS, type CrawlFetcher } from './config.ts';
import type { RobotsSource } from './robots.ts';
import type { CrawlScope } from './scope.ts';
import { parseSitemap } from './sitemap-xml.ts';

// Breadth-first walk from robots.txt sitemap lines (or /sitemap.xml when there are none),
// through sitemap indexes, within the crawl scope, robots rules and file, depth and URL limits.
// Every sitemap URL considered gets one report entry, so a run can explain what it did.

export type SitemapSkipReason =
  | 'duplicate' | 'out_of_scope' | 'blocked' | 'invalid' | 'depth_limit' | 'file_limit' | 'url_limit' | 'time_limit';

export type SitemapFileReport = {
  url: string;
  status: 'fetched' | 'failed' | 'skipped';
  kind?: 'urlset' | 'sitemapindex';
  reason?: SitemapSkipReason;
  errorCode?: string;
  httpStatus?: number;
  urlCount: number;
};

export type SitemapDiscovery = { files: SitemapFileReport[]; urls: string[]; truncated: boolean };

export type SitemapLimits = { maxFiles: number; maxIndexDepth: number; maxUrls: number; maxBytes: number };

export type SitemapDiscoveryInput = {
  seedUrl: string;
  scope: CrawlScope;
  robots: RobotsSource;
  fetcher: CrawlFetcher;
  limits?: SitemapLimits;
  /** Politeness: waits this long before each sitemap request (the robots.txt crawl delay). */
  pauseMs?: number;
  pause?: (ms: number) => Promise<void>;
  /** Epoch ms after which no further sitemap is requested (keeps one step inside its time budget). */
  deadline?: number;
  /** Order in which listed sitemaps are read, when the file limit may leave some out. Default: as listed. */
  order?: (urls: string[]) => string[];
  now?: () => number;
};

const DEFAULT_LIMITS: SitemapLimits = {
  maxFiles: CRAWL_LIMITS.sitemapMaxFiles,
  maxIndexDepth: CRAWL_LIMITS.sitemapMaxIndexDepth,
  maxUrls: CRAWL_LIMITS.sitemapMaxUrls,
  maxBytes: CRAWL_LIMITS.sitemapMaxBytes,
};

async function fetchSitemap(url: string, fetcher: CrawlFetcher, maxBytes: number) {
  try {
    const response = await fetcher(url, {
      maxBytes,
      maxRedirects: CRAWL_LIMITS.sitemapMaxRedirects,
      timeoutMs: CRAWL_LIMITS.sitemapTimeoutMs,
      accept: 'application/xml,text/xml,application/gzip,*/*;q=0.1',
    });
    if (response.status < 200 || response.status >= 300) {
      return { ok: false as const, errorCode: 'SITEMAP_HTTP_ERROR', httpStatus: response.status };
    }
    return { ok: true as const, body: response.body };
  } catch (error) {
    return { ok: false as const, errorCode: error instanceof OutboundError ? `SITEMAP_${error.code}` : 'SITEMAP_FETCH_FAILED' };
  }
}

export async function discoverSitemapUrls(input: SitemapDiscoveryInput): Promise<SitemapDiscovery> {
  const limits = input.limits ?? DEFAULT_LIMITS;
  const seedPolicy = await input.robots.policyFor(input.seedUrl);
  const listed = [...new Set(seedPolicy.sitemaps)];
  const order = input.order ?? ((items: string[]) => items);
  const queue = order(listed.length > 0 ? listed : [`${new URL(input.seedUrl).origin}/sitemap.xml`])
    .map((raw) => ({ raw, depth: 0 }));

  const files: SitemapFileReport[] = [];
  const urls: string[] = [];
  const visited = new Set<string>();
  let fetched = 0;
  let truncated = false;
  const skip = (url: string, reason: SitemapSkipReason) => files.push({ url, status: 'skipped', reason, urlCount: 0 });

  for (let item = queue.shift(); item; item = queue.shift()) {
    const scoped = input.scope.classify(item.raw);
    if (scoped.decision === 'invalid' || !scoped.url || !scoped.normalizedUrl) { skip(item.raw, 'invalid'); continue; }
    if (scoped.decision === 'out_of_scope') { skip(scoped.url, 'out_of_scope'); continue; }
    if (visited.has(scoped.normalizedUrl)) { skip(scoped.url, 'duplicate'); continue; }
    visited.add(scoped.normalizedUrl);
    if (item.depth >= limits.maxIndexDepth) { skip(scoped.url, 'depth_limit'); truncated = true; continue; }
    if (!(await input.robots.policyFor(scoped.url)).isAllowed(scoped.url)) { skip(scoped.url, 'blocked'); continue; }
    if (fetched >= limits.maxFiles) { skip(scoped.url, 'file_limit'); truncated = true; continue; }
    if (urls.length >= limits.maxUrls) { skip(scoped.url, 'url_limit'); truncated = true; continue; }
    const pauseMs = input.pauseMs ?? 0;
    const now = input.now ?? Date.now;
    if (input.deadline !== undefined && now() + pauseMs + CRAWL_LIMITS.sitemapTimeoutMs > input.deadline) {
      skip(scoped.url, 'time_limit');
      truncated = true;
      continue;
    }
    if (pauseMs > 0 && input.pause) await input.pause(pauseMs);

    fetched += 1;
    const download = await fetchSitemap(scoped.url, input.fetcher, limits.maxBytes);
    if (!download.ok) {
      files.push({ url: scoped.url, status: 'failed', errorCode: download.errorCode, httpStatus: download.httpStatus, urlCount: 0 });
      continue;
    }
    const parsed = await parseSitemap(download.body, { maxBytes: limits.maxBytes, maxUrlsPerFile: CRAWL_LIMITS.sitemapMaxUrls });
    if (!parsed.ok) {
      files.push({ url: scoped.url, status: 'failed', errorCode: parsed.errorCode, urlCount: 0 });
      continue;
    }
    files.push({ url: scoped.url, status: 'fetched', kind: parsed.kind, urlCount: parsed.locs.length });
    if (parsed.truncated) truncated = true;
    if (parsed.kind === 'sitemapindex') {
      for (const loc of order(parsed.locs)) queue.push({ raw: loc, depth: item.depth + 1 });
      continue;
    }
    const room = limits.maxUrls - urls.length;
    if (parsed.locs.length > room) truncated = true;
    urls.push(...parsed.locs.slice(0, room));
  }
  return { files, urls, truncated };
}
