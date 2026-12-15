import { EXTRACTOR_VERSION } from '../crawl/html/extract.ts';
import { createRobotsCache, type RobotsPolicy } from '../crawl/robots.ts';
import { createCrawlScope } from '../crawl/scope.ts';
import { normalizeUrl } from '../crawl/url-normalize.ts';
import { discoverSitemapUrls, type SitemapDiscovery } from '../crawl/sitemap-discovery.ts';
import { maskUrl } from './display.ts';
import { createFollower, type HopFetcher, type RobotsCheck, toCrawlFetcher } from './fetch.ts';
import { type Clock, createRequestGate } from './gate.ts';
import { COMPETITOR_CRAWLER_VERSION, COMPETITOR_LIMITS, MAX_PAGES_PER_COMPETITOR, MAX_SITEMAP_PAGES_PER_COMPETITOR } from './limits.ts';
import { fetchCompetitorPage, type PageContext, pageRecord } from './page.ts';
import { type Candidate, type CandidateSet, rankCandidates } from './select.ts';
import { type CompetitorPage, type CompetitorSnapshot, type CompetitorStopReason, summarizeOutcomes } from './snapshot.ts';
import type { CompetitorTarget } from './target.ts';

// One competitor crawl: robots.txt first (HTTPS, then HTTP only if HTTPS cannot be reached; fail closed), the homepage,
// the competitor's own sitemaps (robots.txt Sitemap lines, else /sitemap.xml), then at most 10 same-site pages chosen by
// select.ts. Every request goes through one gate (one at a time, the delay between requests, a request budget and a
// deadline). Kept apart from verified-project crawling: no database, no verification state, no write capability.

/** offerings: the project's own products and services, so comparable pages are inspected first (select.ts). */
export type CompetitorCrawlDeps = { fetcher: HopFetcher; clock: Clock; offerings?: string[] };

type Crawl = PageContext & {
  target: CompetitorTarget;
  scope: ReturnType<typeof createCrawlScope>;
  robotsCache: ReturnType<typeof createRobotsCache>;
  fetcher: ReturnType<typeof toCrawlFetcher>;
  pages: CompetitorPage[];
  offerings: string[];
  startedAt: number;
};

const SITEMAP_LIMITS = {
  maxFiles: COMPETITOR_LIMITS.maxSitemapFiles, maxIndexDepth: COMPETITOR_LIMITS.maxSitemapIndexDepth,
  maxUrls: COMPETITOR_LIMITS.maxSitemapUrls, maxBytes: COMPETITOR_LIMITS.maxSitemapBytes,
};

function start(target: CompetitorTarget, deps: CompetitorCrawlDeps): Crawl {
  const startedAt = deps.clock.now();
  const gate = createRequestGate(deps.clock);
  const scope = createCrawlScope(target.homepageUrls[0]);
  const follow = createFollower({ hop: deps.fetcher, gate, scope });
  const fetcher = toCrawlFetcher(follow);
  const robotsCache = createRobotsCache(fetcher, [], async (policy) => gate.raiseDelay(policy.crawlDelayMs));
  const robots: RobotsCheck = async (url) => {
    const policy = await robotsCache.policyFor(url);
    return { allowed: policy.isAllowed(url), errorCode: policy.status === 'error' ? policy.errorCode ?? 'ROBOTS_UNAVAILABLE' : null };
  };
  return { target, scope, robotsCache, fetcher, follow, robots, gate, hosts: scope.hosts, now: deps.clock.now, fetched: new Set(),
    links: new Map(), pages: [], offerings: deps.offerings ?? [], startedAt };
}

/** HTTPS first; HTTP only when HTTPS could not be reached at all. */
async function chooseHomepage(crawl: Crawl): Promise<{ homepage: string; policy: RobotsPolicy }> {
  const [https, http] = crawl.target.homepageUrls;
  const policy = await crawl.robotsCache.policyFor(https);
  if (policy.status === 'error' && policy.errorCode === 'ROBOTS_WEBSITE_UNREACHABLE' && crawl.gate.stopReason() === null) {
    return { homepage: http, policy: await crawl.robotsCache.policyFor(http) };
  }
  return { homepage: https, policy };
}

/** Candidates in rank order, skipping (and recording) the ones robots.txt disallows, until 10 are allowed. */
async function pickAllowed(crawl: Crawl, ranked: Candidate[]): Promise<{ selected: Candidate[]; disallowed: number }> {
  const selected: Candidate[] = [];
  let disallowed = 0;
  for (const candidate of ranked) {
    if (selected.length >= MAX_SITEMAP_PAGES_PER_COMPETITOR || crawl.gate.stopReason() !== null) break;
    const decision = await crawl.robots(candidate.url);
    if (crawl.gate.stopReason() !== null) break;
    if (decision.allowed) {
      selected.push(candidate);
      continue;
    }
    disallowed += 1;
    if (disallowed <= COMPETITOR_LIMITS.maxRecordedSkips) {
      crawl.pages.push(pageRecord(candidate.url, 'sitemap', candidate.kind, { outcome: 'robots_disallowed', errorCode: decision.errorCode }));
    }
  }
  return { selected, disallowed };
}

async function crawlSitemapPages(crawl: Crawl, seedUrl: string) {
  const deadline = crawl.now() + COMPETITOR_LIMITS.sitemapPhaseMs;
  const discover = (seed: string) => discoverSitemapUrls({
    seedUrl: seed, scope: crawl.scope, robots: crawl.robotsCache, fetcher: crawl.fetcher, limits: SITEMAP_LIMITS, now: crawl.now, deadline,
  });
  let sitemaps = await discover(seedUrl);
  // The homepage moved to the www (or apex) host, but the sitemaps are published on the host that was entered.
  const entered = crawl.target.homepageUrls[0];
  if (sitemaps.urls.length === 0 && new URL(seedUrl).host !== new URL(entered).host && crawl.gate.stopReason() === null) {
    sitemaps = await discover(entered);
  }
  const candidates = rankCandidates(sitemaps.urls, { scope: crawl.scope, exclude: crawl.fetched, offerings: crawl.offerings });
  const { selected, disallowed } = await pickAllowed(crawl, candidates.ranked);
  for (const candidate of selected) {
    const blocked = crawl.gate.checkBudget();
    crawl.pages.push(blocked
      ? pageRecord(candidate.url, 'sitemap', candidate.kind, { outcome: 'skipped_limit', errorCode: blocked.toUpperCase() })
      : await fetchCompetitorPage(crawl, candidate.url, 'sitemap', candidate.kind));
  }
  return { sitemaps, candidates, disallowed };
}

type SitemapReport = { sitemaps: SitemapDiscovery; candidates: CandidateSet; disallowed: number } | null;

/** Which inspected pages link to each other: the internal link structure of the sample, never of the whole site. */
function relatePages(crawl: Crawl): void {
  const position = new Map<string, number>();
  crawl.pages.forEach((page, index) => {
    const normalized = page.outcome === 'ok' ? normalizeUrl(page.url) : null;
    if (normalized?.ok) position.set(normalized.normalizedUrl, index);
  });
  crawl.pages.forEach((page, index) => {
    const targets = [...crawl.links.get(page.url) ?? []].flatMap((url) => position.get(url) ?? []).filter((to) => to !== index);
    page.links_to_sample = [...new Set(targets)].sort((a, b) => a - b).slice(0, MAX_PAGES_PER_COMPETITOR);
  });
}

function finish(crawl: Crawl, stop: CompetitorStopReason, homepage: string, policy: RobotsPolicy, report: SitemapReport): CompetitorSnapshot {
  relatePages(crawl);
  const files = report?.sitemaps.files ?? [];
  const ranked = report?.candidates.ranked ?? [];
  const everyFile = files.length > 0 && files.every((file) => file.status === 'fetched');
  const complete = everyFile && !report?.sitemaps.truncated && ranked.length <= COMPETITOR_LIMITS.maxListedPages;
  const dropped = report?.candidates.dropped ?? { offsite: 0, invalid: 0, non_html: 0, query: 0, private: 0, homepage: 0, duplicate: 0 };
  return {
    crawler_version: COMPETITOR_CRAWLER_VERSION, extractor_version: EXTRACTOR_VERSION, scope_label: 'public_pages_only',
    domain: crawl.target.domain, homepage_url: homepage, homepage_url_display: maskUrl(homepage),
    started_at: new Date(crawl.startedAt).toISOString(), finished_at: new Date(crawl.now()).toISOString(), stop_reason: stop,
    robots: {
      status: policy.status, error_code: policy.errorCode ?? null, http_status: policy.httpStatus ?? null,
      crawl_delay_ms: crawl.gate.delayMs(),
    },
    sitemap: {
      files_fetched: files.filter((file) => file.status === 'fetched').length,
      files_failed: files.filter((file) => file.status === 'failed').length,
      files_skipped: files.filter((file) => file.status === 'skipped').length,
      urls_listed: report?.sitemaps.urls.length ?? 0, truncated: report?.sitemaps.truncated ?? false,
      candidates: report?.candidates.ranked.length ?? 0, dropped, robots_disallowed: report?.disallowed ?? 0,
      listed: complete ? ranked.map((candidate) => candidate.url) : [], listed_complete: complete,
    },
    requests: crawl.gate.requests(),
    pages: crawl.pages,
    outcome_summary: summarizeOutcomes(crawl.pages),
  };
}

export async function crawlCompetitor(target: CompetitorTarget, deps: CompetitorCrawlDeps): Promise<CompetitorSnapshot> {
  const crawl = start(target, deps);
  const { homepage, policy } = await chooseHomepage(crawl);
  if (crawl.gate.stopReason()) return finish(crawl, crawl.gate.stopReason() ?? 'time_limit', homepage, policy, null);
  if (policy.status === 'error') return finish(crawl, 'robots_unavailable', homepage, policy, null);
  const home = await fetchCompetitorPage(crawl, homepage, 'homepage', 'homepage');
  crawl.pages.push(home);
  if (home.outcome !== 'ok') return finish(crawl, crawl.gate.stopReason() ?? 'homepage_failed', homepage, policy, null);
  const report = await crawlSitemapPages(crawl, home.url);
  return finish(crawl, crawl.gate.stopReason() ?? 'completed', homepage, policy, report);
}
