import type { RunStage, RunStatus } from '../analysis/store.ts';
import type { FrontierEntry } from './discovery.ts';
import type { LinkCheckStore } from './links/types.ts';
import type { RuleManifest } from './rule-manifest.ts';
import type { SiteRuleStore } from './site-rules/types.ts';
import { failedPolicy, parseRobotsPolicy, type RobotsPolicy, unrestrictedPolicy } from './robots.ts';

// Data access for site crawls. Implemented with the service-role client (site-supabase-store.ts)
// over the M4.1/M4.3 database functions; a call on a finished run throws RunFinishedError.

export type SiteRunSnapshot = {
  runId: string;
  scope: 'homepage' | 'site';
  status: string;
  stage: string;
  pageLimit: number;
  verified: boolean;
  archived: boolean;
  /** The project's stored normalized URL (the scope is derived from its host). */
  projectUrl: string;
  maxDepth: number;
  crawlDelayMs: number;
  seed: { url: string; normalizedUrl: string } | null;
};

export type ClaimedUrl = {
  id: string; url: string; normalizedUrl: string; depth: number; attempts: number;
  /** How the URL was first discovered (provenance only; see inSitemap for sitemap membership). */
  source: 'seed' | 'sitemap' | 'link' | 'redirect';
  /** A sitemap read in this run lists the URL, however it was first discovered. */
  inSitemap: boolean;
};

/** A URL a sitemap lists, by its normalized form and hex sha-256 hash. */
export type SitemapMember = { normalized_url: string; url_hash: string };

export type StoredRobots = {
  origin: string;
  status: 'found' | 'not_found' | 'error';
  errorCode?: string;
  httpStatus?: number;
  crawlDelayMs: number;
  crawlDelayExceeded: boolean;
  body: string | null;
  sitemaps: string[];
};

export type CrawlCounts = { fetched: number; failed: number; skipped: number; pending: number; leased: number };

/** reported: the provider said so; estimated: from its documented billing rule; unknown: no basis. */
export type UsageSettlement = {
  outcome: 'succeeded' | 'failed' | 'unknown';
  credits: number | null;
  basis: 'reported' | 'estimated' | 'unknown';
};

export type StopReason = 'provider_unavailable' | 'time_limit' | 'step_limit';

export interface SiteCrawlStore extends LinkCheckStore, SiteRuleStore {
  loadSiteRun(runId: string): Promise<SiteRunSnapshot>;
  transition(runId: string, status: RunStatus, stage: RunStage | SiteStage, errorCode?: string, errorMessage?: string): Promise<void>;
  /** Records the rules this run executes, once, before any rule runs (stage discovering). */
  recordRuleManifest(runId: string, manifest: RuleManifest): Promise<void>;
  saveRobots(runId: string, policy: StoredRobots): Promise<void>;
  loadRobots(runId: string): Promise<StoredRobots[]>;
  recordDiscovery(runId: string, robotsStatus: string, sitemapUrlsFound: number, crawlDelayMs: number,
    sitemapTruncated: boolean): Promise<void>;
  enqueue(runId: string, entries: FrontierEntry[]): Promise<number>;
  /** Marks known frontier URLs as listed in a sitemap (at most 1,000 per call); returns rows marked. */
  recordSitemapMembership(runId: string, members: SitemapMember[]): Promise<number>;
  knownUrls(runId: string): Promise<string[]>;
  /** Claims one URL, or returns the URL already leased under this key (idempotent on retry). */
  claim(runId: string, leaseKey: string): Promise<ClaimedUrl | null>;
  /** failedPage is stored (page row plus findings, same transaction) only when the URL ends as failed. */
  complete(runId: string, urlId: string, outcome: 'retry' | 'failed' | 'skipped', code: string,
    failedPage?: Record<string, unknown>): Promise<string>;
  skipPending(runId: string, reason: StopReason): Promise<number>;
  beginRequest(runId: string, key: string, keyPrefix: string): Promise<void>;
  settleRequest(key: string, settlement: UsageSettlement): Promise<void>;
  savePage(runId: string, urlId: string, page: Record<string, unknown>, creditsUsed: number | null, usageKey: string): Promise<string>;
  counts(runId: string): Promise<CrawlCounts>;
  writeSummary(runId: string): Promise<void>;
}

export type SiteStage = 'discovering' | 'verifying_links' | 'aggregating';

export function toStoredRobots(policy: RobotsPolicy): StoredRobots {
  return {
    origin: policy.origin, status: policy.status, errorCode: policy.errorCode, httpStatus: policy.httpStatus,
    crawlDelayMs: policy.crawlDelayMs, crawlDelayExceeded: policy.crawlDelayExceeded,
    body: policy.status === 'found' ? policy.body ?? '' : null, sitemaps: policy.sitemaps.slice(0, 50),
  };
}

/** Rebuilds the policy a previous step fetched, so every step applies identical rules. */
export function fromStoredRobots(stored: StoredRobots): RobotsPolicy {
  if (stored.status === 'found') return parseRobotsPolicy(stored.origin, stored.body ?? '', stored.httpStatus);
  if (stored.status === 'not_found') return unrestrictedPolicy(stored.origin, stored.httpStatus);
  return failedPolicy(stored.origin, stored.errorCode ?? 'ROBOTS_UNAVAILABLE', stored.httpStatus);
}
