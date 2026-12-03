import { z } from 'npm:zod@4.6.7';
import { RunFinishedError } from '../analysis/store.ts';
import { getServiceSupabase } from '../supabase.ts';
import { supabaseLinkCheckStore } from './links/supabase-link-store.ts';
import { supabaseSiteRuleStore } from './site-rules/supabase-site-rule-store.ts';
import type { CrawlCounts, SiteCrawlStore, StoredRobots } from './site-store.ts';

// Service-role adapter for site crawls. Every response is validated; AT002 (run finished or not
// in the expected stage) becomes RunFinishedError so the worker stops cleanly.

type DbError = { code?: string | null; message: string } | null;

function check(error: DbError, operation: string): void {
  if (!error) return;
  if (error.code === 'AT002') throw new RunFinishedError(error.message);
  throw new Error(`${operation} failed: ${error.code ?? 'unknown'} ${error.message}`.slice(0, 300));
}

const uuid = z.string().uuid();

const runSchema = z.object({
  id: uuid,
  scope: z.enum(['homepage', 'site']),
  status: z.string(),
  stage: z.string(),
  page_limit: z.number().int().positive(),
  projects: z.object({
    normalized_url: z.string(),
    verification_status: z.string(),
    verified_at: z.string().nullable(),
    archived: z.boolean(),
  }),
});
const configSchema = z.object({ max_depth: z.number().int(), crawl_delay_ms: z.number().int() }).nullable();
const seedSchema = z.object({ url: z.string(), normalized_url: z.string() }).nullable();
const robotsSchema = z.array(z.object({
  origin: z.string(),
  status: z.enum(['found', 'not_found', 'error']),
  error_code: z.string().nullable(),
  http_status: z.number().int().nullable(),
  crawl_delay_ms: z.number().int().min(1000),
  crawl_delay_exceeded: z.boolean(),
  body: z.string().nullable(),
  sitemaps: z.array(z.string()),
}));
const claimSchema = z.array(z.object({
  id: uuid, url: z.string(), normalized_url: z.string(), depth: z.number().int(), attempts: z.number().int(),
  source: z.enum(['seed', 'sitemap', 'link', 'redirect']), in_sitemap: z.boolean(),
}));
const count = z.number().int().min(0);
const countsSchema = z.object({ fetched: count, failed: count, skipped: count, pending: count, leased: count });
const PAGE_SIZE = 1000;
const MAX_FRONTIER = 50_000;

export function createSupabaseSiteCrawlStore(): SiteCrawlStore {
  let client: ReturnType<typeof getServiceSupabase> | undefined;
  const db = () => (client ??= getServiceSupabase());
  const rpc = async (name: string, args: Record<string, unknown>) => {
    const { data, error } = await db().rpc(name, args);
    check(error, name);
    return data as unknown;
  };

  return {
    ...supabaseLinkCheckStore(rpc),
    ...supabaseSiteRuleStore(rpc),
    async loadSiteRun(runId) {
      const runQuery = await db().from('analysis_runs')
        .select('id,scope,status,stage,page_limit,projects!inner(normalized_url,verification_status,verified_at,archived)')
        .eq('id', runId).single();
      check(runQuery.error, 'load site run');
      const run = runSchema.parse(runQuery.data);
      const configQuery = await db().from('analysis_crawl_configs').select('max_depth,crawl_delay_ms').eq('run_id', runId).maybeSingle();
      check(configQuery.error, 'load crawl config');
      const seedQuery = await db().from('analysis_crawl_urls').select('url,normalized_url')
        .eq('run_id', runId).eq('source', 'seed').maybeSingle();
      check(seedQuery.error, 'load crawl seed');
      const config = configSchema.parse(configQuery.data);
      const seed = seedSchema.parse(seedQuery.data);
      return {
        runId: run.id, scope: run.scope, status: run.status, stage: run.stage, pageLimit: run.page_limit,
        verified: run.projects.verification_status === 'verified' && run.projects.verified_at !== null,
        archived: run.projects.archived, projectUrl: run.projects.normalized_url,
        maxDepth: config?.max_depth ?? 0, crawlDelayMs: config?.crawl_delay_ms ?? 1000,
        seed: seed ? { url: seed.url, normalizedUrl: seed.normalized_url } : null,
      };
    },
    async transition(runId, status, stage, errorCode, errorMessage) {
      await rpc('transition_analysis_run', {
        p_run_id: runId, p_status: status, p_stage: stage, p_error_code: errorCode ?? null, p_error_message: errorMessage ?? null,
      });
    },
    async recordRuleManifest(runId, manifest) {
      await rpc('record_rule_manifest', { p_run_id: runId, p_manifest: manifest });
    },
    async saveRobots(runId, policy) {
      await rpc('save_crawl_robots', { p_run_id: runId, p_policy: {
        origin: policy.origin, status: policy.status, error_code: policy.errorCode ?? null, http_status: policy.httpStatus ?? null,
        crawl_delay_ms: policy.crawlDelayMs, crawl_delay_exceeded: policy.crawlDelayExceeded, body: policy.body,
        sitemaps: policy.sitemaps,
      } });
    },
    async loadRobots(runId) {
      const { data, error } = await db().from('analysis_crawl_robots')
        .select('origin,status,error_code,http_status,crawl_delay_ms,crawl_delay_exceeded,body,sitemaps').eq('run_id', runId);
      check(error, 'load robots policies');
      return robotsSchema.parse(data ?? []).map((row): StoredRobots => ({
        origin: row.origin, status: row.status, errorCode: row.error_code ?? undefined, httpStatus: row.http_status ?? undefined,
        crawlDelayMs: row.crawl_delay_ms, crawlDelayExceeded: row.crawl_delay_exceeded, body: row.body, sitemaps: row.sitemaps,
      }));
    },
    async recordDiscovery(runId, robotsStatus, sitemapUrlsFound, crawlDelayMs, sitemapTruncated) {
      await rpc('record_crawl_discovery', {
        p_run_id: runId, p_robots_status: robotsStatus, p_sitemap_urls_found: sitemapUrlsFound, p_crawl_delay_ms: crawlDelayMs,
        p_sitemap_truncated: sitemapTruncated,
      });
    },
    async enqueue(runId, entries) {
      if (entries.length === 0) return 0;
      return z.number().int().parse(await rpc('enqueue_crawl_urls', { p_run_id: runId, p_urls: entries }));
    },
    async knownUrls(runId) {
      // Paged: PostgREST returns at most max_rows (1,000) rows per request. The frontier is capped
      // at 5,000 rows per run (analysis_crawl_configs.max_frontier_urls).
      const urls: string[] = [];
      for (let from = 0; ; from += PAGE_SIZE) {
        const { data, error } = await db().from('analysis_crawl_urls').select('normalized_url')
          .eq('run_id', runId).order('seq').range(from, from + PAGE_SIZE - 1);
        check(error, 'load known URLs');
        const rows = z.array(z.object({ normalized_url: z.string() })).parse(data ?? []);
        urls.push(...rows.map((row) => row.normalized_url));
        if (rows.length < PAGE_SIZE || urls.length >= MAX_FRONTIER) return urls;
      }
    },
    async claim(runId, leaseKey) {
      const rows = claimSchema.parse(await rpc('claim_crawl_urls', { p_run_id: runId, p_limit: 1, p_lease_key: leaseKey }) ?? []);
      const row = rows[0];
      return row
        ? { id: row.id, url: row.url, normalizedUrl: row.normalized_url, depth: row.depth, attempts: row.attempts, source: row.source,
          inSitemap: row.in_sitemap }
        : null;
    },
    async recordSitemapMembership(runId, members) {
      if (members.length === 0) return 0;
      return z.number().int().parse(await rpc('record_sitemap_membership', {
        p_run_id: runId, p_url_hashes: members.map((member) => member.url_hash),
      }));
    },
    async complete(runId, urlId, outcome, code, failedPage) {
      return z.string().parse(await rpc('complete_crawl_url', {
        p_run_id: runId, p_url_id: urlId, p_outcome: outcome, p_code: code, p_failed_page: failedPage ?? null,
      }));
    },
    async skipPending(runId, reason) {
      return z.number().int().parse(await rpc('skip_pending_crawl_urls', { p_run_id: runId, p_reason: reason }));
    },
    async beginRequest(runId, key, keyPrefix) {
      await rpc('begin_provider_request', { p_run_id: runId, p_key: key, p_key_prefix: keyPrefix });
    },
    async settleRequest(key, settlement) {
      await rpc('settle_provider_request', {
        p_key: key, p_outcome: settlement.outcome, p_credits_used: settlement.credits, p_credits_basis: settlement.basis,
      });
    },
    async savePage(runId, urlId, page, creditsUsed, usageKey) {
      return uuid.parse(await rpc('save_crawled_page', {
        p_run_id: runId, p_crawl_url_id: urlId, p_page: page, p_credits_used: creditsUsed, p_usage_key: usageKey,
      }));
    },
    async counts(runId): Promise<CrawlCounts> {
      return countsSchema.parse(await rpc('crawl_url_counts', { p_run_id: runId }));
    },
    async writeSummary(runId) {
      await rpc('write_run_summary', { p_run_id: runId });
    },
  };
}
