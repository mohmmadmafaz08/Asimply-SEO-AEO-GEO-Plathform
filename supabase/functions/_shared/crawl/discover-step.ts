import { classifyDiscovered, type DiscoveredUrl, type FrontierEntry, toFrontierEntries } from './discovery.ts';
import { plannedPageLimit, type PlannedLimit } from './limits.ts';
import { createRobotsCache } from './robots.ts';
import { createCrawlScope } from './scope.ts';
import { discoverSitemapUrls } from './sitemap-discovery.ts';
import { fromStoredRobots, type SiteCrawlStore, toStoredRobots } from './site-store.ts';
import { normalizeUrl, urlHash } from './url-normalize.ts';
import { DISCOVERY_SITEMAP_BUDGET_MS, type SiteWorkerDeps } from './worker-deps.ts';

// Discovery: robots.txt for the seed origin (fail closed), then sitemaps, then the frontier.
// Returns only counts and limits: durable step state must stay small.

export type DiscoverResult =
  | {
    ok: true;
    seedUrl: string;
    crawlDelayMs: number;
    plannedLimit: number;
    boundBy: PlannedLimit['boundBy'];
    robotsStatus: string;
    sitemapUrls: number;
    sitemapFiles: number;
    sitemapTruncated: boolean;
    enqueued: number;
  }
  | { ok: false; code: string; message: string };

const ENQUEUE_BATCH = 1000;

export async function enqueueAll(store: SiteCrawlStore, runId: string, entries: FrontierEntry[]): Promise<number> {
  let added = 0;
  for (let index = 0; index < entries.length; index += ENQUEUE_BATCH) {
    added += await store.enqueue(runId, entries.slice(index, index + ENQUEUE_BATCH));
  }
  return added;
}

const failure = (code: string, message: string): DiscoverResult => ({ ok: false, code, message });

/**
 * Records which known URLs the sitemaps list, including the seed and URLs already in the frontier
 * (classified as duplicates), so membership never depends on which source found a URL first.
 */
async function recordMembership(store: SiteCrawlStore, runId: string, classified: DiscoveredUrl[]): Promise<void> {
  const listed = new Map<string, string>();
  for (const item of classified) {
    if (!item.normalizedUrl || item.status === 'invalid' || item.status === 'out_of_scope') continue;
    if (!listed.has(item.normalizedUrl)) listed.set(item.normalizedUrl, item.urlHash ?? await urlHash(item.normalizedUrl));
  }
  const members = [...listed].map(([normalized_url, url_hash]) => ({ normalized_url, url_hash }));
  for (let index = 0; index < members.length; index += ENQUEUE_BATCH) {
    await store.recordSitemapMembership(runId, members.slice(index, index + ENQUEUE_BATCH));
  }
}

export async function discover(deps: SiteWorkerDeps, runId: string, startedAt: number): Promise<DiscoverResult> {
  const run = await deps.store.loadSiteRun(runId);
  if (run.scope !== 'site') return failure('NOT_A_SITE_RUN', 'This run is not a site crawl.');
  if (run.archived) return failure('PROJECT_ARCHIVED', 'The project was archived.');
  if (!run.verified) return failure('WEBSITE_NOT_VERIFIED', 'Website ownership is no longer verified.');
  if (!run.seed) return failure('SEED_MISSING', 'The crawl has no starting URL.');
  const normalized = normalizeUrl(run.seed.url);
  if (!normalized.ok || normalized.normalizedUrl !== run.seed.normalizedUrl) {
    return failure('SEED_NORMALIZATION_MISMATCH', 'The starting URL is not in the form the crawler uses.');
  }

  const scope = createCrawlScope(run.seed.url);
  const fetcher = deps.createFetcher(scope);
  const stored = (await deps.store.loadRobots(runId)).map(fromStoredRobots);
  const robots = createRobotsCache(fetcher, stored, (policy) => deps.store.saveRobots(runId, toStoredRobots(policy)));
  const seedPolicy = await robots.policyFor(run.seed.url);
  if (seedPolicy.status === 'error') {
    const detail = seedPolicy.httpStatus ? `HTTP ${seedPolicy.httpStatus}` : seedPolicy.errorCode;
    return failure('ROBOTS_UNAVAILABLE', `robots.txt could not be read (${detail}), so the site was not crawled.`);
  }
  if (seedPolicy.crawlDelayExceeded) {
    return failure('CRAWL_DELAY_TOO_LONG',
      `robots.txt asks for ${Math.round(seedPolicy.crawlDelayMs / 1000)} s between requests, more than the 60 s a crawl supports.`);
  }
  const crawlDelayMs = seedPolicy.crawlDelayMs;

  const sitemaps = await discoverSitemapUrls({
    seedUrl: run.seed.url, scope, robots, fetcher,
    pauseMs: crawlDelayMs, pause: deps.pause, now: deps.now, deadline: deps.now() + DISCOVERY_SITEMAP_BUDGET_MS,
  });
  const seen = new Set(await deps.store.knownUrls(runId));
  const classified = await classifyDiscovered(sitemaps.urls, { scope, robots, seen });
  const enqueued = await enqueueAll(deps.store, runId, toFrontierEntries(classified, { source: 'sitemap', depth: 1 }));
  await recordMembership(deps.store, runId, classified);

  await deps.store.recordDiscovery(runId, seedPolicy.status, sitemaps.urls.length, crawlDelayMs, sitemaps.truncated);
  await deps.store.transition(runId, 'running', 'fetching');
  const planned = plannedPageLimit({ pageLimit: run.pageLimit, crawlDelayMs, elapsedMs: deps.now() - startedAt });
  return {
    ok: true, seedUrl: run.seed.url, crawlDelayMs, plannedLimit: planned.limit, boundBy: planned.boundBy, robotsStatus: seedPolicy.status,
    sitemapUrls: sitemaps.urls.length, sitemapFiles: sitemaps.files.filter((file) => file.status === 'fetched').length,
    sitemapTruncated: sitemaps.truncated, enqueued,
  };
}
