import { RunFinishedError } from '../analysis/store.ts';
import { OutboundError } from '../outbound.ts';
import { enqueueAll } from './discover-step.ts';
import { classifyDiscovered, toFrontierEntries } from './discovery.ts';
import { buildFailedPageRecord } from './failed-page.ts';
import { classifyProviderError, type ProviderPage, successUsage } from './provider.ts';
import { createRobotsCache, type RobotsSource } from './robots.ts';
import { createCrawlScope, type CrawlScope } from './scope.ts';
import { observeSource, type SourceObservation } from './source.ts';
import { type ClaimedUrl, fromStoredRobots, type UsageSettlement, toStoredRobots } from './site-store.ts';
import { urlHash } from './url-normalize.ts';
import type { SiteWorkerDeps } from './worker-deps.ts';

// One page step: claim (idempotent per lease key), re-check scope, robots and DNS, record the
// provider request before sending it, scrape, then save page, findings and usage in one database
// call. A failure that ends the URL stores a failed page with its availability findings in the
// same call that completes it. Returns a few fields only; page bodies never leave this function.

export type PageStepKind =
  | 'empty' | 'saved' | 'skipped' | 'page_failed' | 'page_retry' | 'transient' | 'provider_stop' | 'ended';

export type PageStepResult = { kind: PageStepKind; code?: string; retryAfterMs?: number; more: boolean; at: number };

export type PageStepInput = { runId: string; seedUrl: string; leaseKey: string; attempt: number; crawlDelayMs: number };

const MAX_LINKS_PER_PAGE = 500;

async function context(deps: SiteWorkerDeps, input: PageStepInput) {
  const scope = createCrawlScope(input.seedUrl);
  const fetcher = deps.createFetcher(scope);
  const stored = (await deps.store.loadRobots(input.runId)).map(fromStoredRobots);
  const robots: RobotsSource = createRobotsCache(fetcher, stored,
    (policy) => deps.store.saveRobots(input.runId, toStoredRobots(policy)));
  return { scope, robots, fetcher };
}

async function rejectBeforeRequest(deps: SiteWorkerDeps, input: PageStepInput, claimed: ClaimedUrl, scope: CrawlScope,
  robots: RobotsSource): Promise<PageStepKind | null> {
  const scoped = scope.classify(claimed.url);
  if (scoped.decision === 'invalid' || scoped.decision === 'out_of_scope') {
    await deps.store.complete(input.runId, claimed.id, 'skipped', 'out_of_scope');
    return 'skipped';
  }
  if (!(await robots.policyFor(claimed.url)).isAllowed(claimed.url)) {
    await deps.store.complete(input.runId, claimed.id, 'skipped', 'robots');
    return 'skipped';
  }
  try {
    await deps.assertPublicDestination(claimed.url);
  } catch (error) {
    if (!(error instanceof OutboundError)) throw error;
    const retry = error.code === 'DNS_RESOLUTION_FAILED' || error.code === 'WEBSITE_TIMEOUT';
    const status = await deps.store.complete(input.runId, claimed.id, retry ? 'retry' : 'failed', error.code,
      buildFailedPageRecord({ code: error.code, source: null }));
    return status === 'failed' ? 'page_failed' : 'page_retry';
  }
  return null;
}

async function persist(deps: SiteWorkerDeps, input: PageStepInput, claimed: ClaimedUrl, provider: ProviderPage,
  key: string, scope: CrawlScope, robots: RobotsSource, source: SourceObservation): Promise<{ kind: PageStepKind; code?: string }> {
  if (provider.contentType && !/html/i.test(provider.contentType)) {
    await deps.store.complete(input.runId, claimed.id, 'skipped', 'non_html');
    return { kind: 'skipped' };
  }
  const finalUrl = provider.finalUrl ?? claimed.url;
  const final = scope.classify(finalUrl);
  if (final.decision === 'invalid' || final.decision === 'out_of_scope' || !final.normalizedUrl || !final.url) {
    const code = 'REDIRECTED_OFF_SITE';
    await deps.store.complete(input.runId, claimed.id, 'failed', code, buildFailedPageRecord({ code, source }));
    return { kind: 'page_failed', code };
  }
  if (final.normalizedUrl !== claimed.normalizedUrl) {
    await deps.store.enqueue(input.runId, [{
      url: final.url, normalized_url: final.normalizedUrl, url_hash: await urlHash(final.normalizedUrl),
      source: 'redirect', depth: claimed.depth, skip_reason: 'duplicate_redirect',
    }]);
  }
  const extraction = await deps.extract({
    url: claimed.url, finalUrl: final.url, provider, source, scope, inSitemap: claimed.source === 'sitemap',
  });
  const pageId = await deps.store.savePage(input.runId, claimed.id, extraction.page, provider.creditsUsed, key);
  if (extraction.links.length > 0) {
    const seen = new Set(await deps.store.knownUrls(input.runId));
    const classified = await classifyDiscovered(extraction.links.slice(0, MAX_LINKS_PER_PAGE), { base: finalUrl, scope, robots, seen });
    await enqueueAll(deps.store, input.runId,
      toFrontierEntries(classified, { source: 'link', depth: claimed.depth + 1, discoveredFromPageId: pageId }));
  }
  return { kind: 'saved' };
}

export async function processNextUrl(deps: SiteWorkerDeps, input: PageStepInput): Promise<PageStepResult> {
  let settlement: UsageSettlement | null = null;
  let key = '';
  const finish = async (kind: PageStepKind, extra: Partial<PageStepResult> = {}): Promise<PageStepResult> => {
    const counts = await deps.store.counts(input.runId);
    return { kind, ...extra, more: counts.pending > 0, at: deps.now() };
  };
  try {
    const claimed = await deps.store.claim(input.runId, input.leaseKey);
    if (!claimed) return { kind: 'empty', more: false, at: deps.now() };
    const { scope, robots, fetcher } = await context(deps, input);
    const rejected = await rejectBeforeRequest(deps, input, claimed, scope, robots);
    if (rejected) return await finish(rejected);

    const prefix = `firecrawl:scrape:${input.runId}:${claimed.id}:`;
    key = `${prefix}${input.leaseKey}:a${claimed.attempts}:t${input.attempt}`;
    // The server's own response first, then the crawl delay, then the provider: two requests to the
    // site, spaced as robots.txt asks. A delay too long for one step leaves the source not checked.
    const source = await observeSource(claimed.url, fetcher, input.crawlDelayMs);
    if (source.status !== 'not_checked') await deps.pause(input.crawlDelayMs);
    await deps.store.beginRequest(input.runId, key, prefix);
    let provider: ProviderPage;
    try {
      provider = await deps.scrape(claimed.url);
    } catch (error) {
      const failure = classifyProviderError(error);
      if (!failure) throw error;
      settlement = failure.usage;
      await deps.store.settleRequest(key, failure.usage);
      // Stored only if this was the last attempt (the database decides).
      const status = await deps.store.complete(input.runId, claimed.id, 'retry', failure.code,
        buildFailedPageRecord({ code: failure.code, source }));
      if (failure.scope === 'provider') return await finish('provider_stop', { code: failure.code });
      if (failure.scope === 'transient') return await finish('transient', { code: failure.code, retryAfterMs: failure.retryAfterMs });
      return await finish(status === 'failed' ? 'page_failed' : 'page_retry', { code: failure.code });
    }
    settlement = successUsage(provider.creditsUsed);
    const outcome = await persist(deps, input, claimed, provider, key, scope, robots, source);
    // save_crawled_page records reported credits; otherwise (or when not saved) settle explicitly.
    await deps.store.settleRequest(key, settlement);
    return await finish(outcome.kind, outcome.code ? { code: outcome.code } : {});
  } catch (error) {
    if (!(error instanceof RunFinishedError)) throw error;
    // Cancelled or ended meanwhile: still record what the provider answered, then stop.
    if (settlement && key) await deps.store.settleRequest(key, settlement);
    return { kind: 'ended', more: false, at: deps.now() };
  }
}
