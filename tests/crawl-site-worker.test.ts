import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FirecrawlApiError } from '../supabase/functions/_shared/firecrawl-errors.ts';
import { OutboundError } from '../supabase/functions/_shared/outbound.ts';
import type { ProviderPage } from '../supabase/functions/_shared/crawl/provider.ts';
import { runSiteCrawl, type SiteCrawlResult, type SiteWorkerDeps } from '../supabase/functions/_shared/crawl/site-worker.ts';
import { FakeSiteStore, FakeSteps, htmlPage, RUN_ID, urlset, website } from './helpers/site-crawl-fakes.ts';

type Answer = ProviderPage | Error | ((call: number) => ProviderPage | Error);

type Setup = {
  store?: FakeSiteStore;
  files?: Record<string, string | number>;
  pages?: Record<string, Answer>;
  links?: Record<string, string[]>;
  unsafe?: string[];
  clock?: { now: number; perScrapeMs?: number };
  steps?: FakeSteps;
  instanceId?: string;
  sourceError?: Error;
};

function harness(setup: Setup) {
  const store = setup.store ?? new FakeSiteStore();
  const steps = setup.steps ?? new FakeSteps();
  const site = website(setup.files ?? { '/robots.txt': 'User-agent: *\nAllow: /' });
  const events: string[] = [];
  const ownFetcher = site.fetcher;
  site.fetcher = async (url, request) => {
    events.push(`own:${new URL(url).pathname}`);
    if (setup.sourceError && !url.endsWith('.txt') && !url.endsWith('.xml')) throw setup.sourceError;
    return ownFetcher(url, request);
  };
  const scraped: string[] = [];
  const extracted: Array<{ url: string; inSitemap: boolean | undefined }> = [];
  const calls = new Map<string, number>();
  const clock = setup.clock ?? { now: 1_000_000 };
  const deps: SiteWorkerDeps = {
    store,
    createFetcher: () => site.fetcher,
    createStatusFetcher: () => async () => {
      throw new Error('no link targets in these tests');
    },
    scrape: async (url) => {
      scraped.push(url);
      events.push(`provider:${new URL(url).pathname}`);
      const call = (calls.get(url) ?? 0) + 1;
      calls.set(url, call);
      clock.now += setup.clock?.perScrapeMs ?? 0;
      const configured = setup.pages?.[url];
      const answer = typeof configured === 'function' ? configured(call) : configured ?? htmlPage(url);
      if (answer instanceof Error) throw answer;
      return answer;
    },
    assertPublicDestination: async (url) => {
      if (setup.unsafe?.includes(new URL(url).hostname)) throw new OutboundError('UNSAFE_DESTINATION', 'private');
    },
    extract: async ({ url, provider, source, inSitemap }) => {
      extracted.push({ url, inSitemap });
      return {
        page: { final_url: provider.finalUrl, http_status: provider.httpStatus, fetch_status: 'fetched',
          head_source: { status: source.status, reason: source.status === 'collected' ? null : source.reason } },
        links: setup.links?.[url] ?? [],
      };
    },
    now: () => clock.now,
    pause: async (ms) => {
      events.push(`pause:${ms}`);
    },
  };
  return { store, steps, deps, scraped, site, clock, events, extracted };
}

/** Re-invokes the worker like Inngest: memoized steps replay, a thrown step is retried. */
async function drive(h: ReturnType<typeof harness>, instanceId = 'inngest-run-1'): Promise<SiteCrawlResult> {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      return await runSiteCrawl({ runId: RUN_ID, attempt, instanceId }, h.steps, h.deps);
    } catch {
      // A thrown step is retried with the next attempt; completed steps replay from the memo.
    }
  }
  throw new Error('retries exhausted');
}

const page = (path: string) => `https://example.com${path}`;

test('discovery: robots sitemaps are enqueued once; duplicates, blocked and out-of-scope URLs get their status', async () => {
  const h = harness({ files: {
    '/robots.txt': 'User-agent: *\nDisallow: /private\nSitemap: https://example.com/sitemap.xml',
    '/sitemap.xml': urlset(page('/'), page('/a'), page('/a?utm_source=x'), page('/private/x'), 'https://evil.net/x', page('/b')),
  } });
  const result = await drive(h);
  assert.equal(result.outcome, 'succeeded');
  assert.equal(h.store.status(page('/')), 'fetched');
  assert.equal(h.store.status(page('/a')), 'fetched');
  assert.equal(h.store.status(page('/b')), 'fetched');
  assert.equal(h.store.status(page('/private/x')), 'skipped:robots');
  assert.equal(h.store.status('https://evil.net/x'), 'skipped:out_of_scope');
  assert.equal(h.store.urls.length, 5);
  assert.deepEqual(h.scraped, [page('/'), page('/a'), page('/b')]);
  assert.equal(h.store.run.robotsStatus, 'found');
  assert.equal(h.store.run.sitemapUrlsFound, 6);
  assert.equal(h.store.summaries, 1);
  assert.equal(h.store.reservation.status, 'released');
  assert.deepEqual([...h.store.usage.values()].map((usage) => `${usage.outcome}:${usage.basis}`),
    ['succeeded:reported', 'succeeded:reported', 'succeeded:reported']);
});

test('links found on a page are classified and enqueued one level deeper', async () => {
  const h = harness({ links: { [page('/')]: ['/team', '/team#x', 'mailto:a@b.c', 'https://evil.net/'] } });
  await drive(h);
  assert.equal(h.store.status(page('/team')), 'fetched');
  assert.equal(h.store.urls.find((row) => row.normalizedUrl === page('/team'))?.depth, 1);
  assert.equal(h.store.status('https://evil.net/'), 'absent');
});

test('robots.txt that cannot be read fails the run before any provider request', async () => {
  for (const [file, code] of [[503, 'ROBOTS_UNAVAILABLE'], [403, 'ROBOTS_UNAVAILABLE']] as const) {
    const h = harness({ files: { '/robots.txt': file } });
    const result = await drive(h);
    assert.equal(result.outcome, 'failed');
    assert.equal(result.code, code);
    assert.deepEqual(h.scraped, []);
    assert.equal(h.store.run.errorCode, code);
    assert.equal(h.store.reservation.status, 'released');
  }
});

test('a crawl delay above 60 s fails the run instead of being shortened', async () => {
  const h = harness({ files: { '/robots.txt': 'User-agent: *\nCrawl-delay: 120' } });
  const result = await drive(h);
  assert.equal(result.code, 'CRAWL_DELAY_TOO_LONG');
  assert.deepEqual(h.scraped, []);
});

test('the crawl delay is a durable sleep before every provider request', async () => {
  const h = harness({ files: {
    '/robots.txt': 'User-agent: *\nCrawl-delay: 5\nSitemap: https://example.com/s.xml', '/s.xml': urlset(page('/a')),
  } });
  await drive(h);
  assert.deepEqual(h.steps.sleeps.map(([, ms]) => ms), [5000, 5000], 'one delay per provider request, none after the last');
  assert.equal(h.store.config.crawlDelayMs, 5000);
});

test('budget exhaustion stops claims; unfetched URLs are skipped for budget and the run is partial', async () => {
  const h = harness({ store: new FakeSiteStore('https://example.com', 10, 2), files: {
    '/robots.txt': 'Sitemap: https://example.com/s.xml', '/s.xml': urlset(page('/a'), page('/b'), page('/c')),
  } });
  const result = await drive(h);
  assert.equal(h.scraped.length, 2);
  assert.equal(result.outcome, 'succeeded');
  assert.equal(h.store.run.partial, true);
  assert.equal(h.store.status(page('/c')), 'skipped:budget');
});

test('a provider-wide failure stops the crawl: partial success with pages, failure without', async () => {
  const exhausted = new FirecrawlApiError('FIRECRAWL_CREDITS_EXHAUSTED', 'no credits', 502);
  const files = { '/robots.txt': 'Sitemap: https://example.com/s.xml', '/s.xml': urlset(page('/a'), page('/b')) };
  const later = harness({ files, pages: { [page('/a')]: exhausted } });
  const partial = await drive(later);
  assert.equal(partial.outcome, 'succeeded');
  assert.equal(partial.stop, 'provider_unavailable');
  assert.equal(later.store.status(page('/b')), 'skipped:provider_unavailable');
  assert.equal(later.store.run.partial, true);
  assert.deepEqual([...later.store.usage.values()].map((usage) => `${usage.outcome}:${usage.credits}:${usage.basis}`),
    ['succeeded:1:reported', 'failed:0:estimated']);

  const first = harness({ files, pages: { [page('/')]: new FirecrawlApiError('FIRECRAWL_INVALID_API_KEY', 'key', 502) } });
  const failed = await drive(first);
  assert.equal(failed.outcome, 'failed');
  assert.equal(failed.code, 'FIRECRAWL_INVALID_API_KEY');
  assert.deepEqual(first.scraped, [page('/')]);
});

test('rate limiting backs off durably and retries the same URL', async () => {
  const limited = new FirecrawlApiError('FIRECRAWL_RATE_LIMITED', 'slow down', 429, '20');
  const h = harness({ pages: { [page('/')]: (call) => (call === 1 ? limited : htmlPage(page('/'))) } });
  const result = await drive(h);
  assert.equal(result.outcome, 'succeeded');
  assert.deepEqual(h.scraped, [page('/'), page('/')]);
  assert.deepEqual(h.steps.sleeps.map(([, ms]) => ms), [1000, 20000]);
});

test('repeated provider errors across URLs stop the crawl as provider unavailable', async () => {
  const down = new FirecrawlApiError('FIRECRAWL_UPSTREAM_ERROR', 'down', 502);
  const locs = ['/a', '/b', '/c', '/d', '/e', '/f'].map(page);
  const h = harness({
    files: { '/robots.txt': 'Sitemap: https://example.com/s.xml', '/s.xml': urlset(...locs) },
    pages: Object.fromEntries([page('/'), ...locs].map((url) => [url, down])),
  });
  const result = await drive(h);
  assert.equal(result.outcome, 'failed');
  assert.equal(result.code, 'PROVIDER_UNAVAILABLE');
  assert.equal(h.scraped.length, 5);
  assert.ok([...h.store.usage.values()].every((usage) => usage.outcome === 'failed' && usage.basis === 'unknown'));
});

test('one failing page early does not end the crawl; the failure ratio needs at least five completed pages', async () => {
  const broken = new FirecrawlApiError('FIRECRAWL_SCRAPE_FAILED', 'cannot scrape', 502);
  const locs = ['/a', '/b', '/c'].map(page);
  const h = harness({ files: { '/robots.txt': 'Sitemap: https://example.com/s.xml', '/s.xml': urlset(...locs) },
    pages: { [page('/')]: broken } });
  const result = await drive(h);
  assert.equal(result.outcome, 'succeeded');
  assert.equal(h.store.status(page('/')), 'failed:FIRECRAWL_SCRAPE_FAILED');
  assert.equal(h.scraped.filter((url) => url === page('/')).length, 3, 'a page failure is retried up to three attempts');
  assert.equal(h.store.run.partial, true);
});

test('more than half of at least five completed pages failing fails the run', async () => {
  const broken = new FirecrawlApiError('FIRECRAWL_SCRAPE_FAILED', 'cannot scrape', 502);
  const locs = ['/a', '/b', '/c', '/d', '/e', '/f', '/g'].map(page);
  const h = harness({ store: new FakeSiteStore('https://example.com', 30),
    files: { '/robots.txt': 'Sitemap: https://example.com/s.xml', '/s.xml': urlset(...locs) },
    pages: Object.fromEntries([page('/'), ...locs.slice(0, 4)].map((url) => [url, broken])) });
  const result = await drive(h);
  assert.equal(result.outcome, 'failed');
  assert.equal(result.code, 'TOO_MANY_PAGE_FAILURES');
});

test('unsafe destinations, off-site redirects and non-HTML responses never become fetched pages', async () => {
  const h = harness({
    files: { '/robots.txt': 'Sitemap: https://example.com/s.xml', '/s.xml': urlset(page('/a'), page('/b'), 'https://www.example.com/c') },
    pages: {
      [page('/a')]: htmlPage(page('/a'), { finalUrl: 'https://evil.net/landing' }),
      [page('/b')]: htmlPage(page('/b'), { contentType: 'application/pdf' }),
    },
    unsafe: ['www.example.com'],
  });
  await drive(h);
  assert.equal(h.store.status(page('/a')), 'failed:REDIRECTED_OFF_SITE');
  assert.equal(h.store.status(page('/b')), 'skipped:non_html');
  assert.equal(h.store.status('https://www.example.com/c'), 'failed:UNSAFE_DESTINATION');
  assert.ok(!h.scraped.includes('https://www.example.com/c'), 'no provider request for an unsafe destination');
  assert.deepEqual([...h.store.failedPages.values()].map((failed) => failed.page.fetch_error_code).sort(),
    ['REDIRECTED_OFF_SITE', 'UNSAFE_DESTINATION'], 'each failure is recorded as a failed page; a skipped URL is not');
});

test('a page that fails for good is stored once as a failed page with an availability finding', async () => {
  const broken = new FirecrawlApiError('FIRECRAWL_SCRAPE_FAILED', 'cannot scrape', 502);
  const h = harness({ files: { '/robots.txt': 'Sitemap: https://example.com/s.xml', '/s.xml': urlset(page('/a')) },
    pages: { [page('/')]: broken } });
  await drive(h);
  assert.equal(h.store.failedPages.size, 1, 'retried attempts store nothing; the final failure stores one page');
  const failed = [...h.store.failedPages.values()][0].page;
  assert.equal(failed.fetch_status, 'failed');
  assert.equal(failed.fetch_error_code, 'FIRECRAWL_SCRAPE_FAILED');
  const findings = failed.findings as Array<{ rule_id: string; evidence: Record<string, unknown> }>;
  assert.deepEqual(findings.map((f) => f.rule_id), ['availability.fetch_failed']);
  assert.equal(findings[0].evidence.error_code, 'FIRECRAWL_SCRAPE_FAILED');
  assert.equal(h.store.pages.size, 1, 'the other page is fetched normally');
});

test('the extractor learns whether the sitemap lists the page', async () => {
  const h = harness({ files: { '/robots.txt': 'Sitemap: https://example.com/s.xml', '/s.xml': urlset(page('/a')) },
    links: { [page('/')]: ['/b'] } });
  await drive(h);
  assert.deepEqual(h.extracted.map((e) => `${new URL(e.url).pathname}:${e.inSitemap}`).sort(),
    ['/:false', '/a:true', '/b:false'], 'pages the sitemap does not list are not marked as listed');
});

test('sitemap membership is recorded separately from how a URL was first found', async () => {
  const h = harness({
    files: { '/robots.txt': 'Sitemap: https://example.com/s.xml',
      '/s.xml': urlset(page('/'), page('/a'), page('/a'), page('/b?utm_source=x')) },
    links: { [page('/')]: ['/c', '/a'] },
  });
  await drive(h);
  assert.deepEqual(h.extracted.map((e) => `${new URL(e.url).pathname}:${e.inSitemap}`).sort(),
    ['/:true', '/a:true', '/b:true', '/c:false'], 'the seed listed in the sitemap is known to be listed');
  const seed = h.store.urls.find((row) => row.normalizedUrl === page('/'));
  assert.deepEqual([seed?.source, seed?.inSitemap], ['seed', true], 'first-discovery provenance is kept');
  assert.equal(h.store.urls.filter((row) => row.normalizedUrl === page('/a')).length, 1, 'a duplicate entry adds no row');
});

test('a URL found by a link before the sitemap was read keeps its source and gains membership', async () => {
  const store = new FakeSiteStore();
  store.run.stage = 'fetching';
  await store.enqueue(RUN_ID, [{ url: page('/x'), normalized_url: page('/x'), url_hash: 'aa', source: 'link', depth: 1 }]);
  assert.equal(await store.recordSitemapMembership(RUN_ID, [{ normalized_url: page('/x'), url_hash: 'aa' },
    { normalized_url: page('/unknown'), url_hash: 'bb' }]), 1, 'only known URLs are marked');
  const row = store.urls.find((candidate) => candidate.normalizedUrl === page('/x'));
  assert.deepEqual([row?.source, row?.inSitemap], ['link', true]);
});

test('page rows always match the frontier: fetched and failed pages add up to the processed URLs', async () => {
  const broken = new FirecrawlApiError('FIRECRAWL_SCRAPE_FAILED', 'cannot scrape', 502);
  const h = harness({ files: { '/robots.txt': 'Sitemap: https://example.com/s.xml', '/s.xml': urlset(page('/a'), page('/b'), page('/c')) },
    pages: { [page('/b')]: broken, [page('/c')]: htmlPage(page('/c'), { finalUrl: 'https://evil.net/' }) } });
  const result = await drive(h);
  const counts = await h.store.counts();
  assert.equal(h.store.pages.size, counts.fetched, 'one fetched page row per fetched URL');
  assert.equal(h.store.failedPages.size, counts.failed, 'one failed page row per failed URL');
  assert.equal(result.pages, counts.fetched);
  assert.deepEqual([...h.store.failedPages.values()].map((f) => f.page.failure_attribution).sort(), ['crawler_policy', 'provider']);
});

test('an in-scope redirect target is recorded so it is not fetched again', async () => {
  const h = harness({ files: { '/robots.txt': 'Sitemap: https://example.com/s.xml', '/s.xml': urlset(page('/old'), page('/new')) },
    pages: { [page('/old')]: htmlPage(page('/old'), { finalUrl: page('/new') }) } });
  await drive(h);
  assert.equal(h.store.status(page('/new')), 'fetched', 'listed before the redirect was seen, so it is crawled once');
  const second = harness({ files: { '/robots.txt': 'Sitemap: https://example.com/s.xml', '/s.xml': urlset(page('/old')) },
    pages: { [page('/old')]: htmlPage(page('/old'), { finalUrl: page('/moved') }) } });
  await drive(second);
  assert.equal(second.store.status(page('/moved')), 'skipped:duplicate_redirect');
});

test('cancellation mid-crawl stops the worker without overwriting the cancelled state', async () => {
  const h = harness({ files: { '/robots.txt': 'Sitemap: https://example.com/s.xml', '/s.xml': urlset(page('/a'), page('/b')) } });
  let saves = 0;
  h.store.beforeOperation = (name) => {
    if (name === 'savePage' && (saves += 1) === 2) void h.store.cancel();
  };
  const result = await drive(h);
  assert.equal(result.outcome, 'ended');
  assert.equal(h.store.run.errorCode, 'RUN_CANCELLED');
  assert.ok(h.scraped.length <= 2);
  assert.equal(h.store.reservation.status, 'released');
  assert.ok([...h.store.usage.values()].every((usage) => usage.outcome !== 'pending'));
});

test('a crash after the provider answered retries the same URL; the lost request is recorded as unknown', async () => {
  const h = harness({});
  let crashed = false;
  h.store.beforeOperation = (name) => {
    if (name === 'savePage' && !crashed) {
      crashed = true;
      throw new Error('connection reset');
    }
  };
  const result = await drive(h);
  assert.equal(result.outcome, 'succeeded');
  assert.deepEqual(h.scraped, [page('/'), page('/')], 'exactly-once billing cannot be guaranteed in this window');
  assert.equal(h.store.pages.size, 1);
  assert.equal(h.store.reservation.issued, 1, 'the retried step reuses its lease and draws no extra budget');
  assert.deepEqual([...h.store.usage.values()].map((usage) => usage.outcome).sort(), ['succeeded', 'unknown']);
});

test('replaying a finished run makes no provider request and records nothing twice', async () => {
  const h = harness({ files: { '/robots.txt': 'Sitemap: https://example.com/s.xml', '/s.xml': urlset(page('/a')) } });
  await drive(h);
  const before = { scraped: h.scraped.length, usage: h.store.usage.size, pages: h.store.pages.size };
  const replay = await drive(h);
  assert.equal(replay.outcome, 'succeeded');
  assert.deepEqual({ scraped: h.scraped.length, usage: h.store.usage.size, pages: h.store.pages.size }, before);
});

test('two worker instances for one run never fetch the same URL', async () => {
  const store = new FakeSiteStore();
  const files = { '/robots.txt': 'Sitemap: https://example.com/s.xml', '/s.xml': urlset(page('/a'), page('/b'), page('/c')) };
  const one = harness({ store, files });
  const two = harness({ store, files });
  await Promise.all([drive(one, 'inngest-run-1'), drive(two, 'inngest-run-2')]);
  const all = [...one.scraped, ...two.scraped];
  assert.equal(new Set(all).size, all.length);
  assert.equal(store.pages.size, new Set(all).size, 'each fetched URL is saved once');
  assert.ok(['succeeded', 'failed'].includes(store.run.status));
});

test('the run stops for time before the finish timeout and keeps the rest as skipped', async () => {
  const locs = Array.from({ length: 20 }, (_, i) => page(`/p${i}`));
  const h = harness({ store: new FakeSiteStore('https://example.com', 30),
    files: { '/robots.txt': 'Sitemap: https://example.com/s.xml', '/s.xml': urlset(...locs) },
    clock: { now: 0, perScrapeMs: 15 * 60_000 } });
  const result = await drive(h);
  assert.equal(result.outcome, 'succeeded');
  assert.equal(result.stop, 'time_limit');
  assert.ok(h.scraped.length <= 8, `scraped ${h.scraped.length}`);
  assert.ok(h.store.urls.some((row) => row.skipReason === 'time_limit'));
});

test('a 300-page crawl stays within the step limit with room to finish', async () => {
  const locs = Array.from({ length: 320 }, (_, i) => page(`/p${i}`));
  const h = harness({ store: new FakeSiteStore('https://example.com', 300),
    files: { '/robots.txt': 'Sitemap: https://example.com/s.xml', '/s.xml': urlset(...locs) } });
  const result = await drive(h);
  assert.equal(result.outcome, 'succeeded');
  assert.ok(result.stepsUsed <= 1000, `steps used: ${result.stepsUsed}`);
  assert.equal(h.store.pages.size, result.pages);
  assert.ok(result.pages >= 290);
});

test('durable step outputs stay small and never carry page bodies or provider responses', async () => {
  const h = harness({ files: { '/robots.txt': 'Sitemap: https://example.com/s.xml', '/s.xml': urlset(page('/a'), page('/b')) } });
  await drive(h);
  for (const [id, json] of h.steps.memo) {
    assert.ok(json.length <= 1024, `${id} returned ${json.length} bytes`);
    assert.doesNotMatch(json, /rawHtml|markdown|<html|studio studio/, id);
  }
});

test('each page: server-source request, then the crawl delay, then the provider request', async () => {
  const h = harness({ files: { '/robots.txt': 'User-agent: *\nCrawl-delay: 3', '/': '<html><head><title>Home</title></head></html>' } });
  await drive(h);
  const page = h.events.slice(h.events.indexOf('own:/'));
  assert.deepEqual(page.slice(0, 3), ['own:/', 'pause:3000', 'provider:/']);
  assert.deepEqual(h.steps.sleeps.map(([, ms]) => ms), [3000], 'the durable delay precedes the server request');
  assert.deepEqual((h.store.pages.values().next().value?.page as Record<string, unknown>).head_source, { status: 'collected', reason: null });
});

test('a crawl delay too long to space two requests in one step leaves the source not checked, never rushed', async () => {
  const h = harness({ files: { '/robots.txt': 'User-agent: *\nCrawl-delay: 20' } });
  await drive(h);
  assert.ok(!h.events.includes('own:/'), 'no server-source request for the page');
  const pageStep = h.events.slice(h.events.indexOf('own:/sitemap.xml') + 1);
  assert.deepEqual(pageStep, ['provider:/'], 'the page step makes only the provider request');
  assert.deepEqual((h.store.pages.values().next().value?.page as Record<string, unknown>).head_source,
    { status: 'not_checked', reason: 'crawl_delay' });
});

test('a failed server-source request is recorded as unavailable and the provider request still happens', async () => {
  const h = harness({ sourceError: new OutboundError('WEBSITE_TIMEOUT', 'slow') });
  await drive(h);
  assert.deepEqual(h.scraped, [page('/')]);
  assert.deepEqual((h.store.pages.values().next().value?.page as Record<string, unknown>).head_source,
    { status: 'unavailable', reason: 'WEBSITE_TIMEOUT' });
});

test('a seed that the crawler would normalize differently fails the run before fetching', async () => {
  const store = new FakeSiteStore();
  store.urls[0].normalizedUrl = 'https://example.com/%7eteam';
  const h = harness({ store });
  const result = await drive(h);
  assert.equal(result.code, 'SEED_NORMALIZATION_MISMATCH');
  assert.deepEqual(h.scraped, []);
});
