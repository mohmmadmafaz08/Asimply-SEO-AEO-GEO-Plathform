// In-memory doubles for the crawl coordinator tests. FakeSiteStore mirrors the semantics of the
// database functions (claim with lease key and budget, complete, enqueue, usage intents, page save,
// transitions with frontier closing and run-end cleanup) that pgTAP tests verify against Postgres.
import type { CrawlFetcher } from '../../supabase/functions/_shared/crawl/config.ts';
import type { FrontierEntry } from '../../supabase/functions/_shared/crawl/discovery.ts';
import type {
  ClaimedUrl, CrawlCounts, SiteCrawlStore, SiteRunSnapshot, SitemapMember, StoredRobots, UsageSettlement,
} from '../../supabase/functions/_shared/crawl/site-store.ts';
import type { ProviderPage } from '../../supabase/functions/_shared/crawl/provider.ts';
import { seedUrl } from '../../supabase/functions/_shared/crawl/url-normalize.ts';
import { RunFinishedError } from '../../supabase/functions/_shared/analysis/store.ts';
import type { VerifiedResponse } from '../../supabase/functions/_shared/outbound.ts';
import type {
  ClaimedLinkCheck, LinkCheckRecord, LinkCheckStatus, LinkCloseReason, RequestGate,
} from '../../supabase/functions/_shared/crawl/links/types.ts';
import type { SiteFinding, SiteRuleInput, SiteRuleResult } from '../../supabase/functions/_shared/crawl/site-rules/types.ts';
import type { RuleManifest } from '../../supabase/functions/_shared/crawl/rule-manifest.ts';
import { FakeLinkChecks, type FakeLinkRow } from './fake-link-checks.ts';

type UrlRow = {
  id: string; seq: number; url: string; normalizedUrl: string; hash: string; depth: number; source: string;
  status: 'pending' | 'leased' | 'fetched' | 'failed' | 'skipped'; skipReason?: string; attempts: number;
  leaseKey?: string; pageId?: string; lastError?: string; inSitemap?: boolean;
};
type UsageRow = { outcome: string; credits: number | null; basis: string };

export const RUN_ID = '00000000-0000-4000-8000-0000000000aa';

export class FakeSiteStore implements SiteCrawlStore {
  run = { status: 'queued', stage: 'queued', errorCode: null as string | null, partial: false,
    robotsStatus: null as string | null, sitemapUrlsFound: null as number | null, sitemapTruncated: false,
    verified: true, archived: false };
  config = { maxDepth: 5, crawlDelayMs: 1000 };
  reservation = { reserved: 10, issued: 0, status: 'active' };
  urls: UrlRow[] = [];
  pages = new Map<string, { urlId: string; page: Record<string, unknown> }>();
  /** Pages stored by complete() when a URL ended as failed (complete_crawl_url's failed page). */
  failedPages = new Map<string, { urlId: string; page: Record<string, unknown> }>();
  usage = new Map<string, UsageRow>();
  robots: StoredRobots[] = [];
  summaries = 0;
  transitions: string[] = [];
  /** Called before each store operation; tests use it to cancel or crash at a chosen point. */
  beforeOperation: (name: string) => void = () => undefined;
  /** Database clock (now()) for link-check confirmation times. */
  now: () => number = () => Date.now();
  readonly links = new FakeLinkChecks(() => this.now(), () => this.config.crawlDelayMs);
  summaryLinkChecks: Record<string, number> | null = null;
  private seq = 0;

  /** Eligible internal link targets the run's link graph would yield (plan_link_checks input). */
  set linkTargets(urls: string[]) { this.links.targets = urls; }
  get linkChecks(): FakeLinkRow[] { return this.links.rows; }
  set linkRequestLimit(limit: number) { this.links.requestLimit = limit; }

  constructor(readonly projectUrl = 'https://example.com', readonly pageLimit = 10, reserved = pageLimit) {
    this.reservation.reserved = reserved;
    const seed = seedUrl(projectUrl);
    this.urls.push(this.row(seed, seed, 'seed', 0));
  }

  private row(url: string, normalizedUrl: string, source: string, depth: number): UrlRow {
    this.seq += 1;
    return { id: `url-${this.seq}`, seq: this.seq, url, normalizedUrl, hash: normalizedUrl, depth, source, status: 'pending', attempts: 0 };
  }

  private active(name: string, stages?: string[]): void {
    this.beforeOperation(name);
    if (this.run.status === 'succeeded' || this.run.status === 'failed') throw new RunFinishedError();
    if (stages && !stages.includes(this.run.stage)) throw new RunFinishedError(`not in ${stages.join('/')}`);
  }

  async loadSiteRun(): Promise<SiteRunSnapshot> {
    this.beforeOperation('loadSiteRun');
    const seed = this.urls.find((row) => row.source === 'seed');
    return {
      runId: RUN_ID, scope: 'site', status: this.run.status, stage: this.run.stage, pageLimit: this.pageLimit,
      verified: this.run.verified, archived: this.run.archived, projectUrl: this.projectUrl,
      maxDepth: this.config.maxDepth, crawlDelayMs: this.config.crawlDelayMs,
      seed: seed ? { url: seed.url, normalizedUrl: seed.normalizedUrl } : null,
    };
  }

  async transition(_runId: string, status: string, stage: string, code?: string): Promise<void> {
    this.beforeOperation('transition');
    if ((this.run.status === 'succeeded' || this.run.status === 'failed') && `${this.run.status}/${this.run.stage}` !== `${status}/${stage}`) {
      throw new RunFinishedError();
    }
    if (this.run.stage === 'fetching' && status === 'running' && stage !== 'fetching') {
      const reason = this.reservation.issued >= this.reservation.reserved ? 'budget' : 'limit';
      for (const row of this.urls) {
        if (row.status === 'pending') Object.assign(row, { status: 'skipped', skipReason: reason });
        if (row.status === 'leased') Object.assign(row, { status: 'skipped', skipReason: 'not_completed', lastError: 'NOT_COMPLETED' });
      }
    }
    const finishing = (status === 'succeeded' || status === 'failed') && this.run.status !== status;
    this.run.status = status;
    this.run.stage = stage;
    this.transitions.push(`${status}/${stage}${code ? `:${code}` : ''}`);
    if (status === 'failed') this.run.errorCode = code ?? 'ANALYSIS_FAILED';
    if (status === 'succeeded') {
      this.run.partial = this.urls.some((row) => row.status === 'failed'
        || ['limit', 'budget', 'provider_unavailable', 'time_limit', 'step_limit', 'not_completed', 'lease_expired']
          .includes(row.skipReason ?? ''));
    }
    if (finishing) {
      this.reservation.status = 'released';
      for (const row of this.urls) if (row.status === 'leased') Object.assign(row, { status: 'failed', lastError: 'RUN_ENDED' });
      for (const usage of this.usage.values()) if (usage.outcome === 'pending') usage.outcome = 'unknown';
      this.links.close('RUN_ENDED');
    }
  }

  async cancel(): Promise<void> {
    await this.transition(RUN_ID, 'failed', 'failed', 'RUN_CANCELLED');
  }

  /** record_rule_manifest: written once (a retried start step sends the same manifest). */
  ruleManifest: RuleManifest | null = null;
  ruleManifestWrites = 0;

  async recordRuleManifest(_runId: string, manifest: RuleManifest): Promise<void> {
    this.active('recordRuleManifest', ['discovering']);
    this.ruleManifestWrites += 1;
    this.ruleManifest ??= manifest;
  }

  async saveRobots(_runId: string, policy: StoredRobots): Promise<void> {
    this.active('saveRobots', ['discovering', 'fetching']);
    if (!this.robots.some((stored) => stored.origin === policy.origin)) this.robots.push(policy);
  }

  async loadRobots(): Promise<StoredRobots[]> {
    this.beforeOperation('loadRobots');
    return [...this.robots];
  }

  async recordDiscovery(_runId: string, robotsStatus: string, sitemapUrlsFound: number, crawlDelayMs: number,
    sitemapTruncated: boolean): Promise<void> {
    this.active('recordDiscovery', ['discovering']);
    Object.assign(this.run, { robotsStatus, sitemapUrlsFound, sitemapTruncated });
    this.config.crawlDelayMs = crawlDelayMs;
  }

  async enqueue(_runId: string, entries: FrontierEntry[]): Promise<number> {
    this.active('enqueue', ['discovering', 'fetching']);
    let added = 0;
    for (const entry of entries) {
      if (this.urls.some((row) => row.hash === entry.normalized_url)) continue;
      const row = this.row(entry.url, entry.normalized_url, entry.source, entry.depth);
      if (entry.skip_reason) Object.assign(row, { status: 'skipped', skipReason: entry.skip_reason });
      else if (entry.depth > this.config.maxDepth) Object.assign(row, { status: 'skipped', skipReason: 'depth' });
      this.urls.push(row);
      added += 1;
    }
    return added;
  }

  async recordSitemapMembership(_runId: string, members: SitemapMember[]): Promise<number> {
    this.active('recordSitemapMembership', ['discovering', 'fetching']);
    const listed = new Set(members.map((member) => member.normalized_url));
    const rows = this.urls.filter((row) => listed.has(row.normalizedUrl) && !row.inSitemap);
    for (const row of rows) row.inSitemap = true;
    return rows.length;
  }

  async knownUrls(): Promise<string[]> {
    this.beforeOperation('knownUrls');
    return this.urls.map((row) => row.normalizedUrl);
  }

  async claim(_runId: string, leaseKey: string): Promise<ClaimedUrl | null> {
    this.active('claim', ['fetching']);
    const held = this.urls.find((row) => row.status === 'leased' && row.leaseKey === leaseKey);
    const pick = held ?? (() => {
      const inFlight = this.urls.filter((row) => row.status === 'fetched' || row.status === 'leased').length;
      if (this.reservation.issued >= this.reservation.reserved || inFlight >= this.pageLimit) return undefined;
      const next = this.urls.filter((row) => row.status === 'pending').sort((a, b) => a.depth - b.depth || a.seq - b.seq)[0];
      if (!next) return undefined;
      Object.assign(next, { status: 'leased', leaseKey, attempts: next.attempts + 1 });
      this.reservation.issued += 1;
      return next;
    })();
    return pick
      ? { id: pick.id, url: pick.url, normalizedUrl: pick.normalizedUrl, depth: pick.depth, attempts: pick.attempts,
        source: pick.source as ClaimedUrl['source'], inSitemap: pick.inSitemap === true }
      : null;
  }

  async complete(_runId: string, urlId: string, outcome: 'retry' | 'failed' | 'skipped', code: string,
    failedPage?: Record<string, unknown>): Promise<string> {
    this.active('complete', ['fetching']);
    const row = this.urls.find((candidate) => candidate.id === urlId);
    if (!row) throw new Error('unknown url');
    if (['fetched', 'failed', 'skipped'].includes(row.status)) return row.status;
    if (outcome === 'retry' && row.attempts < 3) Object.assign(row, { status: 'pending', lastError: code, leaseKey: undefined });
    else if (outcome === 'skipped') Object.assign(row, { status: 'skipped', skipReason: code });
    else {
      Object.assign(row, { status: 'failed', lastError: code });
      if (failedPage) {
        const pageId = `failed-${row.id}`;
        this.failedPages.set(pageId, { urlId, page: { ...failedPage, fetch_error_code: code } });
        row.pageId = pageId;
      }
    }
    return row.status;
  }

  async skipPending(_runId: string, reason: string): Promise<number> {
    this.active('skipPending', ['fetching']);
    const pending = this.urls.filter((row) => row.status === 'pending');
    for (const row of pending) Object.assign(row, { status: 'skipped', skipReason: reason });
    return pending.length;
  }

  async beginRequest(_runId: string, key: string, prefix: string): Promise<void> {
    this.active('beginRequest', ['fetching']);
    for (const [other, usage] of this.usage) if (other !== key && other.startsWith(prefix) && usage.outcome === 'pending') usage.outcome = 'unknown';
    if (!this.usage.has(key)) this.usage.set(key, { outcome: 'pending', credits: null, basis: 'unknown' });
  }

  async settleRequest(key: string, settlement: UsageSettlement): Promise<void> {
    this.beforeOperation('settleRequest');
    const row = this.usage.get(key);
    if (!row) return;
    if (row.outcome === 'pending' || row.outcome === 'unknown') {
      Object.assign(row, { outcome: settlement.outcome, credits: settlement.credits, basis: settlement.basis });
    } else if (row.basis === 'unknown' && settlement.basis !== 'unknown') {
      Object.assign(row, { credits: settlement.credits, basis: settlement.basis });
    }
  }

  async savePage(_runId: string, urlId: string, page: Record<string, unknown>, credits: number | null, key: string): Promise<string> {
    this.active('savePage', ['fetching']);
    const row = this.urls.find((candidate) => candidate.id === urlId);
    if (!row) throw new Error('unknown url');
    if (row.status === 'fetched' && row.pageId) return row.pageId;
    const pageId = `page-${row.id}`;
    this.pages.set(pageId, { urlId, page });
    const usage = this.usage.get(key);
    const settled = { outcome: 'succeeded', credits, basis: credits === null ? 'unknown' : 'reported' };
    if (!usage) this.usage.set(key, settled);
    else if (usage.outcome === 'pending' || usage.outcome === 'unknown') Object.assign(usage, settled);
    Object.assign(row, { status: 'fetched', pageId });
    return pageId;
  }

  async counts(): Promise<CrawlCounts> {
    this.beforeOperation('counts');
    const count = (status: UrlRow['status']) => this.urls.filter((row) => row.status === status).length;
    return { fetched: count('fetched'), failed: count('failed'), skipped: count('skipped'), pending: count('pending'), leased: count('leased') };
  }

  async writeSummary(): Promise<void> {
    this.active('writeSummary', ['aggregating']);
    this.summaries += 1;
    this.summaryLinkChecks = this.links.summary();
  }

  async planLinkChecks(_runId: string, limit: number): Promise<number> {
    this.active('planLinkChecks', ['verifying_links']);
    return this.links.plan(limit);
  }

  async claimLinkCheck(_runId: string, leaseKey: string): Promise<ClaimedLinkCheck | null> {
    this.active('claimLinkCheck', ['verifying_links']);
    return this.links.claim(leaseKey);
  }

  async beginLinkRequest(_runId: string, checkId: string, leaseKey: string): Promise<RequestGate> {
    this.active('beginLinkRequest', ['verifying_links']);
    return this.links.begin(checkId, leaseKey);
  }

  async recordLinkCheck(_runId: string, checkId: string, leaseKey: string, expected: number, record: LinkCheckRecord): Promise<void> {
    this.active('recordLinkCheck', ['verifying_links']);
    this.links.record(checkId, leaseKey, expected, record);
  }

  async linkCheckStatus(): Promise<LinkCheckStatus> {
    this.beforeOperation('linkCheckStatus');
    return this.links.status();
  }

  /** Snapshot site_rule_input returns (tests set it); defaults to the run with no pages. */
  siteRuleInput: SiteRuleInput | null = null;
  /** Stored site findings by fingerprint identity (rule, page, subject), with their affected pages. */
  siteFindings = new Map<string, { finding: SiteFinding; pages: Set<string> }>();
  siteCoverage: SiteRuleResult['coverage'] | null = null;
  siteSaves = 0;

  async loadSiteRuleInput(): Promise<SiteRuleInput> {
    this.active('loadSiteRuleInput', ['aggregating']);
    return this.siteRuleInput ?? { seed_url: seedUrl(this.projectUrl), pages: [], checks: [], link_targets: [],
      coverage: { fetched: 0, failed: 0, pending: 0, leased: 0, skipped: {}, partial: false,
        sitemap_truncated: this.run.sitemapTruncated, frontier_limit_reached: false } };
  }

  async saveSiteFindings(_runId: string, result: SiteRuleResult): Promise<number> {
    this.active('saveSiteFindings', ['aggregating']);
    this.siteSaves += 1;
    let inserted = 0;
    for (const finding of result.findings) {
      const key = `${finding.rule_id}|${finding.page_id ?? ''}|${finding.subject}`;
      const stored = this.siteFindings.get(key) ?? (inserted += 1, { finding, pages: new Set<string>() });
      for (const page of finding.page_ids) stored.pages.add(page);
      this.siteFindings.set(key, stored);
    }
    this.siteCoverage = result.coverage;
    return inserted;
  }

  async closeLinkChecks(_runId: string, reason: LinkCloseReason): Promise<number> {
    this.active('closeLinkChecks', ['verifying_links', 'aggregating']);
    return this.links.close(reason);
  }

  status(normalizedUrl: string): string {
    const row = this.urls.find((candidate) => candidate.normalizedUrl === normalizedUrl);
    return row ? `${row.status}${row.skipReason ? `:${row.skipReason}` : ''}${row.lastError && row.status === 'failed' ? `:${row.lastError}` : ''}` : 'absent';
  }
}

/** Inngest-like step runner: completed steps are memoized as JSON; sleeps are recorded once. */
export class FakeSteps {
  memo = new Map<string, string>();
  executed: string[] = [];
  sleeps: Array<[string, number]> = [];

  async run<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const saved = this.memo.get(id);
    if (saved !== undefined) return JSON.parse(saved) as T;
    const value = await fn();
    const json = JSON.stringify(value ?? null);
    this.memo.set(id, json);
    this.executed.push(id);
    return JSON.parse(json) as T;
  }

  /** Called when a sleep first happens (tests advance their clock by it). */
  onSleep: (ms: number) => void = () => undefined;

  async sleep(id: string, ms: number): Promise<void> {
    if (this.memo.has(id)) return;
    this.memo.set(id, 'null');
    this.sleeps.push([id, ms]);
    this.onSleep(ms);
  }
}

export function website(files: Record<string, string | number>): { fetcher: CrawlFetcher; fetched: string[] } {
  const fetched: string[] = [];
  const fetcher: CrawlFetcher = async (url) => {
    fetched.push(url);
    const file = files[new URL(url).pathname];
    const status = typeof file === 'number' ? file : file === undefined ? 404 : 200;
    const response: VerifiedResponse = {
      status, finalUrl: url, headers: new Headers(), redirectChain: [],
      body: new TextEncoder().encode(typeof file === 'string' ? file : ''),
    };
    return response;
  };
  return { fetcher, fetched };
}

export function htmlPage(url: string, overrides: Partial<ProviderPage> = {}): ProviderPage {
  return {
    httpStatus: 200, finalUrl: url, contentType: 'text/html; charset=utf-8', creditsUsed: 1,
    markdown: 'studio '.repeat(40), rawHtml: `<html><body><h1>${url}</h1>${'<p>text</p>'.repeat(50)}</body></html>`,
    ...overrides,
  };
}

export const urlset = (...locs: string[]) =>
  `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locs.map((loc) => `<url><loc>${loc}</loc></url>`).join('')}</urlset>`;
