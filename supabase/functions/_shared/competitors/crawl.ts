import { EXTRACTOR_VERSION } from '../crawl/html/extract.ts';
import type { RobotsPolicy } from '../crawl/robots.ts';
import { discoverSitemapUrls } from '../crawl/sitemap-discovery.ts';
import { maskUrl } from './display.ts';
import { COMPETITOR_CRAWLER_VERSION, COMPETITOR_LIMITS, MAX_SITEMAP_PAGES_PER_COMPETITOR, PAGES_PER_STEP } from './limits.ts';
import { fetchCompetitorPage, pageRecord } from './page.ts';
import { type CompetitorCrawlDeps, type Crawl, mergeProgress, type Progress, relatedPages, resumeCrawl, type StepRunner } from './progress.ts';
import { type Candidate, orderSitemaps, rankCandidates } from './select.ts';
import { type CompetitorSnapshot, type CompetitorStopReason, summarizeOutcomes } from './snapshot.ts';
import type { CompetitorTarget } from './target.ts';

// One competitor crawl: robots.txt first (HTTPS, then HTTP only if HTTPS cannot be reached; fail closed), the homepage,
// the competitor's own sitemaps (robots.txt Sitemap lines, else /sitemap.xml), then at most 10 same-site pages chosen by
// select.ts. Every request goes through one gate (one at a time, the delay between requests, a request budget and a
// deadline), which carries over from step to step (progress.ts). Kept apart from verified-project crawling: no
// database, no verification state, no write capability.

const SITEMAP_LIMITS = {
  maxFiles: COMPETITOR_LIMITS.maxSitemapFiles, maxIndexDepth: COMPETITOR_LIMITS.maxSitemapIndexDepth,
  maxUrls: COMPETITOR_LIMITS.maxSitemapUrls, maxBytes: COMPETITOR_LIMITS.maxSitemapBytes,
};
const NONE_DROPPED = { offsite: 0, invalid: 0, non_html: 0, query: 0, private: 0, homepage: 0, duplicate: 0 };
const NO_SITEMAP: CompetitorSnapshot['sitemap'] = { files_fetched: 0, files_failed: 0, files_skipped: 0, urls_listed: 0, truncated: false, candidates: 0,
  dropped: NONE_DROPPED, robots_disallowed: 0, listed: [], listed_complete: false };

/** HTTPS first; HTTP only when HTTPS could not be reached at all. */
async function chooseHomepage(crawl: Crawl, target: CompetitorTarget): Promise<{ homepage: string; policy: RobotsPolicy }> {
  const [https, http] = target.homepageUrls;
  const policy = await crawl.robotsCache.policyFor(https);
  if (policy.status === 'error' && policy.errorCode === 'ROBOTS_WEBSITE_UNREACHABLE' && crawl.gate.stopReason() === null) {
    return { homepage: http, policy: await crawl.robotsCache.policyFor(http) };
  }
  return { homepage: https, policy };
}

type Opened = { progress: Progress; startedAt: number; homepage: string; robots: CompetitorSnapshot['robots']; seed: string | null; stop: CompetitorStopReason | null };

/** robots.txt and the homepage. `seed` is the address the homepage was finally read from. */
async function open(target: CompetitorTarget, deps: CompetitorCrawlDeps): Promise<Opened> {
  const startedAt = deps.clock.now();
  const crawl = resumeCrawl(target, deps, null);
  const { homepage, policy } = await chooseHomepage(crawl, target);
  const done = (seed: string | null, stop: CompetitorStopReason | null): Opened => ({
    progress: crawl.added(), startedAt, homepage, seed, stop,
    robots: { status: policy.status, error_code: policy.errorCode ?? null, http_status: policy.httpStatus ?? null, crawl_delay_ms: crawl.gate.delayMs() },
  });
  if (crawl.gate.stopReason()) return done(null, crawl.gate.stopReason());
  if (policy.status === 'error') return done(null, 'robots_unavailable');
  const home = await fetchCompetitorPage(crawl, homepage, 'homepage', 'homepage');
  crawl.pages.push(home);
  return home.outcome === 'ok' ? done(home.url, null) : done(null, crawl.gate.stopReason() ?? 'homepage_failed');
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

type Listed = { progress: Progress; selected: Pick<Candidate, 'url' | 'kind'>[]; sitemap: CompetitorSnapshot['sitemap'] };

/** The sitemaps and the pages chosen from them. No page is requested here. */
async function list(target: CompetitorTarget, deps: CompetitorCrawlDeps, before: Progress, seedUrl: string): Promise<Listed> {
  const crawl = resumeCrawl(target, deps, before);
  const deadline = crawl.now() + COMPETITOR_LIMITS.sitemapPhaseMs;
  const discover = (seed: string) => discoverSitemapUrls({
    seedUrl: seed, scope: crawl.scope, robots: crawl.robotsCache, fetcher: crawl.fetcher, limits: SITEMAP_LIMITS, now: crawl.now, deadline, order: orderSitemaps,
  });
  let sitemaps = await discover(seedUrl);
  // The homepage moved to the www (or apex) host, but the sitemaps are published on the host that was entered.
  const entered = target.homepageUrls[0];
  if (sitemaps.urls.length === 0 && new URL(seedUrl).host !== new URL(entered).host && crawl.gate.stopReason() === null) {
    sitemaps = await discover(entered);
  }
  const { ranked, dropped } = rankCandidates(sitemaps.urls, { scope: crawl.scope, exclude: crawl.fetched, offerings: crawl.offerings });
  const { selected, disallowed } = await pickAllowed(crawl, ranked);
  const count = (status: string) => sitemaps.files.filter((file) => file.status === status).length;
  const complete = sitemaps.files.length > 0 && count('fetched') === sitemaps.files.length && !sitemaps.truncated && ranked.length <= COMPETITOR_LIMITS.maxListedPages;
  return {
    progress: crawl.added(), selected: selected.map(({ url, kind }) => ({ url, kind })),
    sitemap: { files_fetched: count('fetched'), files_failed: count('failed'), files_skipped: count('skipped'), urls_listed: sitemaps.urls.length, truncated: sitemaps.truncated,
      candidates: ranked.length, dropped, robots_disallowed: disallowed, listed: complete ? ranked.map((candidate) => candidate.url) : [], listed_complete: complete },
  };
}

async function readPages(target: CompetitorTarget, deps: CompetitorCrawlDeps, before: Progress, batch: Listed['selected']): Promise<Progress> {
  const crawl = resumeCrawl(target, deps, before);
  for (const candidate of batch) {
    const blocked = crawl.gate.checkBudget();
    crawl.pages.push(blocked
      ? pageRecord(candidate.url, 'sitemap', candidate.kind, { outcome: 'skipped_limit', errorCode: blocked.toUpperCase() })
      : await fetchCompetitorPage(crawl, candidate.url, 'sitemap', candidate.kind));
  }
  return crawl.added();
}

function snapshotOf(target: CompetitorTarget, opened: Opened, progress: Progress, sitemap: CompetitorSnapshot['sitemap']): CompetitorSnapshot {
  const pages = relatedPages(progress);
  return {
    crawler_version: COMPETITOR_CRAWLER_VERSION, extractor_version: EXTRACTOR_VERSION, scope_label: 'public_pages_only',
    domain: target.domain, homepage_url: opened.homepage, homepage_url_display: maskUrl(opened.homepage),
    started_at: new Date(opened.startedAt).toISOString(), finished_at: new Date(progress.gate.lastEnd ?? opened.startedAt).toISOString(),
    stop_reason: opened.stop ?? progress.gate.stop ?? 'completed',
    robots: { ...opened.robots, crawl_delay_ms: progress.gate.delay }, sitemap, requests: progress.gate.count, pages, outcome_summary: summarizeOutcomes(pages),
  };
}

const direct: StepRunner = { run: (_id, fn) => fn() };

/** Outside its steps this only combines their results, so a durable runner can repeat it without a new request. */
export async function crawlCompetitor(target: CompetitorTarget, deps: CompetitorCrawlDeps, steps: StepRunner = direct): Promise<CompetitorSnapshot> {
  const opened = await steps.run('home', () => open(target, deps));
  const { seed } = opened;
  if (seed === null) return snapshotOf(target, opened, opened.progress, NO_SITEMAP);
  const listed = await steps.run('sitemap', () => list(target, deps, opened.progress, seed));
  let progress = mergeProgress(opened.progress, listed.progress);
  for (let at = 0; at < listed.selected.length; at += PAGES_PER_STEP) {
    const before = progress;
    progress = mergeProgress(before, await steps.run(`pages-${at / PAGES_PER_STEP + 1}`, () => readPages(target, deps, before, listed.selected.slice(at, at + PAGES_PER_STEP))));
  }
  return snapshotOf(target, opened, progress, listed.sitemap);
}
