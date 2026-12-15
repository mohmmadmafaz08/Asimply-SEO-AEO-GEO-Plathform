import { createRobotsCache, failedPolicy, parseRobotsPolicy, type RobotsPolicy, type RobotsStatus, unrestrictedPolicy } from '../crawl/robots.ts';
import { createCrawlScope } from '../crawl/scope.ts';
import { normalizeUrl } from '../crawl/url-normalize.ts';
import { createFollower, type HopFetcher, type RobotsCheck, toCrawlFetcher } from './fetch.ts';
import { type Clock, createRequestGate, type GateState } from './gate.ts';
import { MAX_PAGES_PER_COMPETITOR } from './limits.ts';
import type { PageContext } from './page.ts';
import type { CompetitorPage } from './snapshot.ts';
import type { CompetitorTarget } from './target.ts';

// One crawl runs as several short steps, because an Edge Function may use only about two seconds of CPU and a large
// website needs more. This is what a step hands to the next one as plain JSON: the request budget and delay, the
// robots.txt files as fetched (so every step applies the same rules without asking again) and the pages read so far.

export type StepRunner = { run<T>(id: string, fn: () => Promise<T>): Promise<T> };

/** offerings: the project's own products and services, so comparable pages are inspected first (select.ts). */
export type CompetitorCrawlDeps = { fetcher: HopFetcher; clock: Clock; offerings?: string[] };

type StoredPolicy = { origin: string; status: RobotsStatus; errorCode: string | null; httpStatus: number | null; body: string | null };

export type Progress = {
  gate: GateState;
  robots: StoredPolicy[];
  pages: CompetitorPage[];
  /** Normalized final addresses already observed. */
  fetched: string[];
  /** Hashed internal link targets by page address: enough to relate the inspected pages, small enough to pass on. */
  links: Record<string, string[]>;
};

export type Crawl = PageContext & {
  scope: ReturnType<typeof createCrawlScope>;
  robotsCache: ReturnType<typeof createRobotsCache>;
  fetcher: ReturnType<typeof toCrawlFetcher>;
  pages: CompetitorPage[];
  offerings: string[];
  /** What this step added. */
  added: () => Progress;
};

/** FNV-1a, 32 bit. Only compared within one crawl of at most eleven pages. */
function hashed(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) hash = Math.imul(hash ^ value.charCodeAt(index), 0x01000193) >>> 0;
  return hash.toString(36);
}

const stored = (policy: RobotsPolicy): StoredPolicy => ({ origin: policy.origin, status: policy.status, errorCode: policy.errorCode ?? null,
  httpStatus: policy.httpStatus ?? null, body: policy.body ?? null });

function restored(policy: StoredPolicy): RobotsPolicy {
  const httpStatus = policy.httpStatus ?? undefined;
  if (policy.status === 'found' && policy.body !== null) return parseRobotsPolicy(policy.origin, policy.body, httpStatus);
  if (policy.status === 'not_found') return unrestrictedPolicy(policy.origin, httpStatus);
  return failedPolicy(policy.origin, policy.errorCode ?? 'ROBOTS_UNAVAILABLE', httpStatus);
}

/** The crawl as it stands after `before`; without it, a new one. */
export function resumeCrawl(target: CompetitorTarget, deps: CompetitorCrawlDeps, before: Progress | null): Crawl {
  const gate = createRequestGate(deps.clock, undefined, before?.gate);
  const scope = createCrawlScope(target.homepageUrls[0]);
  const follow = createFollower({ hop: deps.fetcher, gate, scope });
  const fetcher = toCrawlFetcher(follow);
  const known = (before?.robots ?? []).map(restored);
  const robotsCache = createRobotsCache(fetcher, known, async (policy) => gate.raiseDelay(policy.crawlDelayMs));
  const robots: RobotsCheck = async (url) => {
    const policy = await robotsCache.policyFor(url);
    return { allowed: policy.isAllowed(url), errorCode: policy.status === 'error' ? policy.errorCode ?? 'ROBOTS_UNAVAILABLE' : null };
  };
  const fetched = new Set(before?.fetched);
  const links = new Map<string, Set<string>>();
  const pages: CompetitorPage[] = [];
  return {
    scope, robotsCache, fetcher, follow, robots, gate, hosts: scope.hosts, now: deps.clock.now, fetched, links, pages, offerings: deps.offerings ?? [],
    added: () => ({
      gate: gate.state(), robots: robotsCache.policies().filter((policy) => !known.includes(policy)).map(stored), pages,
      fetched: [...fetched].filter((url) => !before?.fetched.includes(url)),
      links: Object.fromEntries([...links].map(([url, targets]) => [url, [...new Set([...targets].map(hashed))]])),
    }),
  };
}

export const mergeProgress = (before: Progress, added: Progress): Progress => ({
  gate: added.gate, robots: [...before.robots, ...added.robots], pages: [...before.pages, ...added.pages], fetched: [...before.fetched, ...added.fetched],
  links: { ...before.links, ...added.links },
});

/** Which inspected pages link to each other: the internal link structure of the sample, never of the whole site. */
export function relatedPages(progress: Progress): CompetitorPage[] {
  const position = new Map<string, number>();
  progress.pages.forEach((page, index) => {
    const normalized = page.outcome === 'ok' ? normalizeUrl(page.url) : null;
    if (normalized?.ok) position.set(hashed(normalized.normalizedUrl), index);
  });
  return progress.pages.map((page, index) => {
    const targets = (progress.links[page.url] ?? []).flatMap((hash) => position.get(hash) ?? []).filter((to) => to !== index);
    return { ...page, links_to_sample: [...new Set(targets)].sort((a, b) => a - b).slice(0, MAX_PAGES_PER_COMPETITOR) };
  });
}
