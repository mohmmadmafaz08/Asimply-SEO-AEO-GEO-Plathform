import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCompetitorHopFetcher } from '../supabase/functions/_shared/competitors/client.ts';
import { crawlCompetitor } from '../supabase/functions/_shared/competitors/crawl.ts';
import { createRequestGate } from '../supabase/functions/_shared/competitors/gate.ts';
import {
  COMPETITOR_LIMITS, COMPETITOR_USER_AGENT, MAX_PAGES_PER_COMPETITOR,
} from '../supabase/functions/_shared/competitors/limits.ts';
import { pageKind } from '../supabase/functions/_shared/competitors/page-kind.ts';
import { competitorSnapshotSchema } from '../supabase/functions/_shared/competitors/snapshot.ts';
import { parseCompetitorTarget } from '../supabase/functions/_shared/competitors/target.ts';
import { createCrawlScope } from '../supabase/functions/_shared/crawl/scope.ts';
import { OutboundError, type OutboundTransport } from '../supabase/functions/_shared/outbound.ts';
import { fakeSite, type FakeRoute, pageHtml, sitemapXml } from './helpers/competitor-site.ts';

const ORIGIN = 'https://rival.com';
const ROBOTS = `User-agent: *\nAllow: /\nSitemap: ${ORIGIN}/sitemap.xml\n`;

function target(raw = 'rival.com') {
  const result = parseCompetitorTarget(raw, { projectDomain: 'mysite.com' });
  assert.ok(result.ok);
  return result.target;
}

function site(routes: Record<string, FakeRoute>, sitemapLocs: string[] = [], robots = ROBOTS) {
  return fakeSite({
    [`${ORIGIN}/robots.txt`]: { body: robots, contentType: 'text/plain' },
    [`${ORIGIN}/sitemap.xml`]: { body: sitemapXml(...sitemapLocs), contentType: 'application/xml' },
    [`${ORIGIN}/`]: { body: pageHtml({ title: 'Rival Studio | Web design', description: 'We design websites.', h1: 'Websites that work' }) },
    ...routes,
  });
}

const page = (title: string): FakeRoute => ({ body: pageHtml({ title, h1: title }) });

async function run(fake: ReturnType<typeof fakeSite>, raw?: string) {
  const snapshot = await crawlCompetitor(target(raw), { fetcher: fake.fetcher, clock: fake.clock });
  competitorSnapshotSchema.parse(snapshot);
  return snapshot;
}

test('robots.txt first, then the homepage, the sitemap and up to ten chosen pages; the snapshot validates', async () => {
  const locs = [`${ORIGIN}/services/web-design`, `${ORIGIN}/about`, `${ORIGIN}/faq`, `${ORIGIN}/blog/post-one`];
  const fake = site(Object.fromEntries(locs.map((loc) => [loc, page(loc.split('/').pop() ?? '')])), locs);
  const snapshot = await run(fake);
  assert.deepEqual(fake.requested().slice(0, 3), [`${ORIGIN}/robots.txt`, `${ORIGIN}/`, `${ORIGIN}/sitemap.xml`]);
  assert.equal(snapshot.stop_reason, 'completed');
  assert.equal(snapshot.scope_label, 'public_pages_only');
  assert.equal(snapshot.crawler_version, 'competitor-v3');
  assert.deepEqual(snapshot.pages.map((item) => [item.kind, item.outcome]), [
    ['homepage', 'ok'], ['service', 'ok'], ['about', 'ok'], ['faq', 'ok'], ['article', 'ok'],
  ]);
  const home = snapshot.pages[0];
  assert.equal(home.title, 'Rival Studio | Web design');
  assert.equal(home.h1, 'Websites that work');
  assert.deepEqual(home.headings.map((heading) => heading.text), ['Websites that work'], 'navigation and footer headings are left out');
  assert.equal(snapshot.requests, fake.log.length);
  assert.equal(snapshot.outcome_summary.ok, 5);
});

test('the user agent names the product and its information page, and is what the outbound client sends', async () => {
  assert.equal(COMPETITOR_USER_AGENT, 'AsimplyBot/1.0 (+https://asimply.ai/bot)');
  const { transport, written } = socketTransport(['HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 2\r\n\r\nok']);
  const hop = createCompetitorHopFetcher(createCrawlScope(`${ORIGIN}/`), { transport });
  const result = await hop(`${ORIGIN}/`, { maxBytes: 1000, timeoutMs: 1000, accept: 'text/html' });
  assert.equal(result.kind, 'response');
  assert.match(written.join(''), /\r\nUser-Agent: AsimplyBot\/1\.0 \(\+https:\/\/asimply\.ai\/bot\)\r\n/);
  assert.doesNotMatch(written.join(''), /cookie|authorization/i, 'no cookies, no credentials');
});

test('the outbound client reports a same-site redirect without following it, and refuses another domain unseen', async () => {
  const same = socketTransport(['HTTP/1.1 301 Moved\r\nLocation: https://www.rival.com/\r\n\r\n']);
  const hop = createCompetitorHopFetcher(createCrawlScope(`${ORIGIN}/`), { transport: same.transport });
  assert.deepEqual(await hop(`${ORIGIN}/`, { maxBytes: 1000, timeoutMs: 1000, accept: 'text/html' }),
    { kind: 'redirect', status: 301, location: 'https://www.rival.com/' });
  assert.equal(same.connected.length, 1, 'the redirect target was not contacted');

  const offsite = socketTransport(['HTTP/1.1 302 Found\r\nLocation: https://evil.example/\r\n\r\n']);
  const hop2 = createCompetitorHopFetcher(createCrawlScope(`${ORIGIN}/`), { transport: offsite.transport });
  assert.deepEqual(await hop2(`${ORIGIN}/`, { maxBytes: 1000, timeoutMs: 1000, accept: 'text/html' }), { kind: 'offsite_redirect', status: 302 });
  assert.deepEqual(offsite.resolved, ['rival.com'], 'the other domain was never resolved');
});

test('private addresses and hosts outside the competitor are blocked before any connection', async () => {
  const internal = socketTransport([], { 'rival.com': ['10.0.0.8'] });
  const hop = createCompetitorHopFetcher(createCrawlScope(`${ORIGIN}/`), { transport: internal.transport });
  await assert.rejects(hop(`${ORIGIN}/`, { maxBytes: 1000, timeoutMs: 1000, accept: 'text/html' }),
    (error: unknown) => error instanceof OutboundError && error.code === 'UNSAFE_DESTINATION');
  assert.equal(internal.connected.length, 0);
  const rebinding = socketTransport([], { 'rival.com': ['93.184.216.34', '169.254.169.254'] });
  await assert.rejects(createCompetitorHopFetcher(createCrawlScope(`${ORIGIN}/`), { transport: rebinding.transport })(
    `${ORIGIN}/`, { maxBytes: 1000, timeoutMs: 1000, accept: 'text/html' }), (error: unknown) => error instanceof OutboundError);
  assert.equal(rebinding.connected.length, 0);
  const other = socketTransport([]);
  await assert.rejects(createCompetitorHopFetcher(createCrawlScope(`${ORIGIN}/`), { transport: other.transport })(
    'https://other.example/', { maxBytes: 1000, timeoutMs: 1000, accept: 'text/html' }),
  (error: unknown) => error instanceof OutboundError && error.code === 'UNSAFE_DESTINATION');
  assert.deepEqual(other.resolved, [], 'refused before DNS');
  const oversized = socketTransport([`HTTP/1.1 200 OK\r\nContent-Length: 5000\r\n\r\n${'x'.repeat(5000)}`]);
  await assert.rejects(createCompetitorHopFetcher(createCrawlScope(`${ORIGIN}/`), { transport: oversized.transport })(
    `${ORIGIN}/`, { maxBytes: 1000, timeoutMs: 1000, accept: 'text/html' }),
  (error: unknown) => error instanceof OutboundError && error.code === 'RESPONSE_TOO_LARGE');
});

test('robots.txt disallow is honoured: those pages are recorded and never requested', async () => {
  const locs = [`${ORIGIN}/services/a`, `${ORIGIN}/services/b`, `${ORIGIN}/about`];
  const fake = site(Object.fromEntries(locs.map((loc) => [loc, page(loc)])), locs,
    `User-agent: *\nDisallow: /services/\nSitemap: ${ORIGIN}/sitemap.xml\n`);
  const snapshot = await run(fake);
  assert.ok(!fake.requested().some((url) => url.includes('/services/')));
  assert.deepEqual(snapshot.pages.filter((item) => item.outcome === 'robots_disallowed').map((item) => item.url),
    [`${ORIGIN}/services/a`, `${ORIGIN}/services/b`]);
  assert.equal(snapshot.sitemap.robots_disallowed, 2);
  const blocked = site({}, [], 'User-agent: AsimplyBot\nDisallow: /\n');
  const none = await run(blocked);
  assert.equal(none.stop_reason, 'homepage_failed');
  assert.equal(none.pages[0].outcome, 'robots_disallowed');
  assert.deepEqual(blocked.requested(), [`${ORIGIN}/robots.txt`]);
});

test('an unreadable robots.txt stops the crawl (fail closed); a missing one allows it', async () => {
  const failing = site({ [`${ORIGIN}/robots.txt`]: { status: 503, body: 'down' } });
  const stopped = await run(failing);
  assert.equal(stopped.stop_reason, 'robots_unavailable');
  assert.deepEqual(failing.requested(), [`${ORIGIN}/robots.txt`]);
  assert.equal(stopped.pages.length, 0);
  const missing = site({ [`${ORIGIN}/robots.txt`]: { status: 404, body: '' } });
  const crawled = await run(missing);
  assert.equal(crawled.robots.status, 'not_found');
  assert.equal(crawled.pages[0].outcome, 'ok');
});

test('HTTPS is tried first; HTTP only when HTTPS cannot be reached', async () => {
  const fake = fakeSite({
    [`${ORIGIN}/robots.txt`]: { error: 'WEBSITE_UNREACHABLE' },
    'http://rival.com/robots.txt': { body: 'User-agent: *\nAllow: /\n' },
    'http://rival.com/': { body: pageHtml({ title: 'Plain HTTP' }) },
  });
  const snapshot = await run(fake);
  assert.deepEqual(fake.requested().slice(0, 3), [`${ORIGIN}/robots.txt`, 'http://rival.com/robots.txt', 'http://rival.com/']);
  assert.equal(snapshot.homepage_url, 'http://rival.com/');
  assert.equal(snapshot.pages[0].title, 'Plain HTTP');
});

test('redirects: www/apex hops are followed one request at a time with robots.txt checked; other domains never', async () => {
  const fake = site({
    [`${ORIGIN}/`]: { redirect: 'https://www.rival.com/' },
    'https://www.rival.com/robots.txt': { body: 'User-agent: *\nAllow: /\n' },
    'https://www.rival.com/': page('Home on www'),
    [`${ORIGIN}/about`]: { offsite: true },
    [`${ORIGIN}/services`]: { redirect: 'https://evil.example/landing' },
    [`${ORIGIN}/faq`]: { redirect: `${ORIGIN}/faq-2` },
    [`${ORIGIN}/faq-2`]: { redirect: `${ORIGIN}/faq` },
  }, [`${ORIGIN}/about`, `${ORIGIN}/services`, `${ORIGIN}/faq`]);
  const snapshot = await run(fake);
  assert.equal(snapshot.pages[0].url, 'https://www.rival.com/');
  assert.equal(snapshot.pages[0].title, 'Home on www');
  assert.ok(fake.requested().indexOf('https://www.rival.com/robots.txt') < fake.requested().indexOf('https://www.rival.com/'));
  assert.ok(!fake.requested().some((url) => url.includes('evil.example')));
  const outcome = (path: string) => snapshot.pages.find((item) => item.url === `${ORIGIN}${path}`)?.outcome;
  assert.equal(outcome('/about'), 'redirected_offsite');
  assert.equal(outcome('/services'), 'redirected_offsite');
  const loop = snapshot.pages.find((item) => item.url === `${ORIGIN}/faq`);
  assert.deepEqual([loop?.outcome, loop?.error_code], ['fetch_failed', 'REDIRECT_LOOP']);
});

test('sitemap entries on other domains, subdomains, other ports, with queries or in private areas are dropped unrequested', async () => {
  const locs = ['https://other.example/services', 'https://cdn.rival.com/services', 'https://rival.com:8443/services',
    `${ORIGIN}/services?ref=1`, `${ORIGIN}/my-account`, `${ORIGIN}/cart`, `${ORIGIN}/brochure.pdf`, `${ORIGIN}/services`,
    'http://www.rival.com/services'];
  const fake = site({ [`${ORIGIN}/services`]: page('Services') }, locs);
  const snapshot = await run(fake);
  assert.deepEqual(fake.requested(), [`${ORIGIN}/robots.txt`, `${ORIGIN}/`, `${ORIGIN}/sitemap.xml`, `${ORIGIN}/services`]);
  assert.deepEqual(snapshot.sitemap.dropped, { offsite: 3, invalid: 0, non_html: 1, query: 1, private: 2, homepage: 0, duplicate: 1 });
  assert.equal(snapshot.sitemap.candidates, 1);
});

test('at most ten sitemap pages plus the homepage, chosen the same way whatever the sitemap order', async () => {
  const paths = ['/blog/a-very-long-article-name', '/services/seo', '/services', '/about-us', '/team', '/faq', '/help/billing',
    '/products/widget', '/contact', '/blog', '/careers', '/case-studies/acme', '/privacy-policy', '/tag/news', '/pricing'];
  const locs = paths.map((path) => `${ORIGIN}${path}`);
  const routes = Object.fromEntries(locs.map((loc) => [loc, page(loc)]));
  const first = await run(site(routes, locs));
  const second = await run(site(routes, [...locs].reverse()));
  const chosen = (snapshot: typeof first) => snapshot.pages.slice(1).map((item) => new URL(item.url).pathname);
  assert.equal(first.pages.length, MAX_PAGES_PER_COMPETITOR);
  assert.deepEqual(chosen(first), chosen(second));
  assert.deepEqual(chosen(first), ['/services', '/pricing', '/services/seo', '/team', '/products/widget', '/case-studies/acme', '/faq', '/contact',
    '/blog', '/about-us']);
});

test('size, type and status failures become page outcomes; the crawl goes on', async () => {
  const locs = [`${ORIGIN}/services/big`, `${ORIGIN}/services/pdf`, `${ORIGIN}/services/broken`, `${ORIGIN}/services/fine`];
  const fake = site({
    [`${ORIGIN}/services/big`]: { error: 'RESPONSE_TOO_LARGE' },
    [`${ORIGIN}/services/pdf`]: { contentType: 'application/pdf', body: '%PDF' },
    [`${ORIGIN}/services/broken`]: { status: 500, body: 'error' },
    [`${ORIGIN}/services/fine`]: page('Fine'),
  }, locs);
  const snapshot = await run(fake);
  const outcomes = Object.fromEntries(snapshot.pages.map((item) => [new URL(item.url).pathname, item.outcome]));
  assert.deepEqual(outcomes, { '/': 'ok', '/services/big': 'too_large', '/services/pdf': 'not_html', '/services/broken': 'http_error',
    '/services/fine': 'ok' });
  const requests = fake.log;
  assert.equal(requests.find((entry) => entry.url.endsWith('/services/fine'))?.request.maxBytes, COMPETITOR_LIMITS.maxPageBytes);
  assert.equal(requests.find((entry) => entry.url.endsWith('/robots.txt'))?.request.maxBytes, 500 * 1024);
  assert.ok((requests.find((entry) => entry.url.endsWith('/sitemap.xml'))?.request.maxBytes ?? Infinity) <= COMPETITOR_LIMITS.maxSitemapBytes);
  assert.ok(requests.every((entry) => entry.request.timeoutMs <= COMPETITOR_LIMITS.requestTimeoutMs));
});

test('at least one second between requests, one at a time; a longer robots.txt crawl delay is honoured', async () => {
  const locs = [`${ORIGIN}/services`, `${ORIGIN}/about`];
  const fast = site(Object.fromEntries(locs.map((loc) => [loc, page(loc)])), locs);
  await run(fast);
  for (let i = 1; i < fast.log.length; i += 1) {
    assert.ok(fast.log[i].start - fast.log[i - 1].end >= 1_000, `gap before ${fast.log[i].url}`);
    assert.ok(fast.log[i].start >= fast.log[i - 1].end, 'never overlapping');
  }
  const slow = site(Object.fromEntries(locs.map((loc) => [loc, page(loc)])), locs, `User-agent: *\nCrawl-delay: 3\nSitemap: ${ORIGIN}/sitemap.xml\n`);
  const snapshot = await run(slow);
  assert.equal(snapshot.robots.crawl_delay_ms, 3_000);
  for (let i = 1; i < slow.log.length; i += 1) assert.ok(slow.log[i].start - slow.log[i - 1].end >= 3_000);
});

test('the time budget stops the crawl before it is exceeded; unrequested pages are recorded as skipped', async () => {
  const locs = Array.from({ length: 10 }, (_, i) => `${ORIGIN}/services/s${i}`);
  const fake = site(Object.fromEntries(locs.map((loc) => [loc, { error: 'WEBSITE_TIMEOUT' } as FakeRoute])), locs);
  const snapshot = await run(fake);
  assert.equal(snapshot.stop_reason, 'time_limit');
  const elapsed = Date.parse(snapshot.finished_at) - Date.parse(snapshot.started_at);
  assert.ok(elapsed <= COMPETITOR_LIMITS.maxTotalMs, `elapsed ${elapsed}`);
  assert.ok(snapshot.outcome_summary.timeout >= 1);
  assert.ok(snapshot.outcome_summary.skipped_limit >= 1);
  assert.equal(snapshot.pages.length, MAX_PAGES_PER_COMPETITOR);
});

test('the request budget counts every redirect hop and stops the crawl', async () => {
  const locs = Array.from({ length: 10 }, (_, i) => `${ORIGIN}/services/s${i}`);
  const routes: Record<string, FakeRoute> = {};
  for (const loc of locs) {
    routes[loc] = { redirect: `${loc}-1` };
    routes[`${loc}-1`] = { redirect: `${loc}-2` };
    routes[`${loc}-2`] = { redirect: `${loc}-3` };
    routes[`${loc}-3`] = page(loc);
  }
  const fake = site(routes, locs);
  const snapshot = await run(fake);
  assert.equal(snapshot.stop_reason, 'request_limit');
  assert.equal(fake.log.length, COMPETITOR_LIMITS.maxRequests);
  assert.equal(snapshot.requests, COMPETITOR_LIMITS.maxRequests);
});

test('two sitemap URLs that end on the same page produce one observation', async () => {
  const fake = site({
    [`${ORIGIN}/services`]: page('Services'),
    [`${ORIGIN}/our-services`]: { redirect: `${ORIGIN}/services` },
  }, [`${ORIGIN}/services`, `${ORIGIN}/our-services`]);
  const snapshot = await run(fake);
  assert.deepEqual(snapshot.pages.map((item) => item.outcome), ['ok', 'ok', 'duplicate']);
});

test('the gate runs concurrent callers one at a time with the delay between them', async () => {
  const fake = fakeSite({});
  const gate = createRequestGate(fake.clock);
  const spans: Array<[number, number]> = [];
  const work = async () => {
    const begin = fake.clock.now();
    await fake.clock.sleep(200);
    spans.push([begin, fake.clock.now()]);
  };
  await Promise.all([gate.run(work), gate.run(work), gate.run(work)]);
  assert.equal(spans.length, 3);
  for (let i = 1; i < spans.length; i += 1) assert.ok(spans[i][0] - spans[i - 1][1] >= 1_000);
});

type SocketTransport = { transport: OutboundTransport; written: string[]; connected: string[]; resolved: string[] };

function socketTransport(responses: string[], addresses: Record<string, string[]> = {}): SocketTransport {
  const written: string[] = [];
  const connected: string[] = [];
  const resolved: string[] = [];
  let index = 0;
  const transport: OutboundTransport = {
    resolveAddresses: async (hostname) => {
      resolved.push(hostname);
      return addresses[hostname] ?? ['93.184.216.34'];
    },
    runtime: {
      connect: async ({ hostname }) => {
        connected.push(hostname);
        const response = responses[index];
        index += 1;
        if (response === undefined) throw new Error('Unexpected connection');
        let sent = false;
        return {
          readable: new ReadableStream<Uint8Array>({
            pull(controller) {
              if (sent) return controller.close();
              sent = true;
              controller.enqueue(new TextEncoder().encode(response));
            },
          }),
          writable: new WritableStream<Uint8Array>({ write: (chunk) => { written.push(new TextDecoder().decode(chunk)); } }),
          close: () => undefined,
        };
      },
      startTls: async (connection) => connection,
    },
  };
  return { transport, written, connected, resolved };
}

test('a crawl continued from stored steps makes the same requests and gives the same snapshot', async () => {
  const locs = [`${ORIGIN}/services/a`, `${ORIGIN}/services/b`, `${ORIGIN}/services/c`, `${ORIGIN}/about`];
  const routes = { ...Object.fromEntries(locs.map((loc) => [loc, page(loc)])),
    [`${ORIGIN}/`]: { body: `<html><head><title>Home</title></head><body><h1>Home</h1><a href="/services/c">C</a><a href="/about">About</a></body></html>` } };
  const whole = site(routes, locs, `User-agent: *\nCrawl-delay: 4\nAllow: /\nSitemap: ${ORIGIN}/sitemap.xml\n`);
  const expected = await run(whole);
  const fake = site(routes, locs, `User-agent: *\nCrawl-delay: 4\nAllow: /\nSitemap: ${ORIGIN}/sitemap.xml\n`);
  // As a durable runner does: everything passed on is JSON, and each step runs on a replay of the ones before it.
  const done = new Map<string, string>();
  const once = () => crawlCompetitor(target(), { fetcher: fake.fetcher, clock: fake.clock }, { run: async <T>(id: string, fn: () => Promise<T>): Promise<T> => {
    const earlier = done.get(id);
    if (earlier !== undefined) return JSON.parse(earlier) as T;
    done.set(id, JSON.stringify(await fn()));
    throw new Error('continue later');
  } });
  let snapshot = null;
  for (let attempt = 0; attempt < 10 && !snapshot; attempt += 1) snapshot = await once().catch(() => null);
  assert.deepEqual([...done.keys()], ['home', 'sitemap', 'pages-1', 'pages-2', 'pages-3', 'pages-4']);
  assert.deepEqual(snapshot, expected);
  assert.deepEqual(fake.requested(), whole.requested(), 'robots.txt is requested once for the whole crawl');
  assert.equal(snapshot!.robots.crawl_delay_ms, 4000, 'the delay the site asked for holds in every step');
  assert.equal(snapshot!.pages[0].links_to_sample.length, 2, 'links between pages of different steps are kept');
});

test('a large website that lists its posts first: page sitemaps are read first, so service pages are compared', async () => {
  const index = `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['post-sitemap', 'post-sitemap2', 'author-sitemap', 'page-sitemap']
    .map((name) => `<sitemap><loc>${ORIGIN}/${name}.xml</loc></sitemap>`).join('')}</sitemapindex>`;
  const posts = Array.from({ length: 20 }, (_, n) => `${ORIGIN}/blog/post-${n}`);
  const fake = site({ [`${ORIGIN}/sitemap.xml`]: { body: index, contentType: 'application/xml' },
    [`${ORIGIN}/page-sitemap.xml`]: { body: sitemapXml(`${ORIGIN}/services/web-design`, `${ORIGIN}/pricing`), contentType: 'application/xml' },
    [`${ORIGIN}/post-sitemap.xml`]: { body: sitemapXml(...posts), contentType: 'application/xml' },
    ...Object.fromEntries([`${ORIGIN}/services/web-design`, `${ORIGIN}/pricing`, ...posts].map((loc) => [loc, page(loc)])) });
  const snapshot = await run(fake);
  assert.deepEqual(snapshot.pages.slice(0, 3).map((item) => item.kind), ['homepage', 'service', 'pricing']);
  assert.equal(snapshot.sitemap.listed_complete, false, 'a list that was cut short is not complete');
});

test('page kinds: an address that only contains a price word is not a price page', () => {
  const kind = (path: string) => pageKind(`${ORIGIN}${path}`);
  assert.deepEqual(['/pricing', '/services/pricing', '/web-design-cost', '/our-prices/'].map(kind), ['pricing', 'pricing', 'pricing', 'pricing']);
  assert.deepEqual(['/services/cloud-assessment-cost-optimization', '/portfolio/house-price-prediction', '/docs/cost-to-make-a-mobile-app', '/case-studies/ai-driven-health-support-app'].map(kind),
    ['service', 'case_study', 'other', 'case_study']);
});
