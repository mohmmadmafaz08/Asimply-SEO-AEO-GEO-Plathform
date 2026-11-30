import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyDiscovered, toFrontierEntries } from '../supabase/functions/_shared/crawl/discovery.ts';
import { createCrawlScope } from '../supabase/functions/_shared/crawl/scope.ts';
import { parseRobotsPolicy, type RobotsSource } from '../supabase/functions/_shared/crawl/robots.ts';
import { urlHash } from '../supabase/functions/_shared/crawl/url-normalize.ts';

const scope = createCrawlScope('https://example.com/');
const robots: RobotsSource = {
  policyFor: async (url) => parseRobotsPolicy(new URL(url).origin, 'User-agent: *\nDisallow: /private'),
};

test('every discovered URL gets exactly one status', async () => {
  const seen = new Set(['https://example.com/']);
  const results = await classifyDiscovered([
    '/about', 'https://example.com/about?utm_source=x', 'https://example.com/#top', '/private/x', 'https://evil.net/',
    'javascript:void(0)', 'https://example.com/report.pdf', 'https://www.example.com/team',
  ], { base: 'https://example.com/', scope, robots, seen });

  assert.deepEqual(results.map((result) => [result.raw, result.status]), [
    ['/about', 'eligible'],
    ['https://example.com/about?utm_source=x', 'duplicate'],
    ['https://example.com/#top', 'duplicate'],
    ['/private/x', 'blocked'],
    ['https://evil.net/', 'out_of_scope'],
    ['javascript:void(0)', 'invalid'],
    ['https://example.com/report.pdf', 'non_html'],
    ['https://www.example.com/team', 'eligible'],
  ]);
  assert.equal(results[0].normalizedUrl, 'https://example.com/about');
  assert.equal(results[0].urlHash, await urlHash('https://example.com/about'));
  assert.equal(results[5].reason, 'unsupported_scheme');
  assert.ok(seen.has('https://example.com/about') && seen.has('https://www.example.com/team'));
});

test('frontier entries match enqueue_crawl_urls: eligible pending, blocked and non-HTML skipped with a reason', async () => {
  const results = await classifyDiscovered(['/a', '/private', 'https://evil.net/x', '/a', 'mailto:x@y.z', '/f.zip'],
    { base: 'https://example.com/', scope, robots, seen: new Set() });
  const entries = toFrontierEntries(results, { source: 'link', depth: 2, discoveredFromPageId: '11111111-1111-4111-8111-111111111111' });
  assert.deepEqual(entries.map((entry) => [entry.normalized_url, entry.skip_reason ?? null]), [
    ['https://example.com/a', null],
    ['https://example.com/private', 'robots'],
    ['https://example.com/f.zip', 'non_html'],
  ]);
  for (const entry of entries) {
    assert.match(entry.url_hash, /^[0-9a-f]{64}$/);
    assert.equal(entry.source, 'link');
    assert.equal(entry.depth, 2);
    assert.equal(entry.discovered_from_page_id, '11111111-1111-4111-8111-111111111111');
  }
});

test('out-of-scope URLs listed in a sitemap are recorded; out-of-scope links are not', async () => {
  const results = await classifyDiscovered(['https://evil.net/x'], { scope, robots, seen: new Set() });
  assert.deepEqual(toFrontierEntries(results, { source: 'link', depth: 1 }), []);
  assert.deepEqual(toFrontierEntries(results, { source: 'sitemap', depth: 1 }).map((entry) => entry.skip_reason), ['out_of_scope']);
});

test('robots.txt failure blocks every in-scope URL', async () => {
  const failing: RobotsSource = { policyFor: async (url) => ({
    origin: new URL(url).origin, status: 'error', errorCode: 'ROBOTS_UNAVAILABLE', crawlDelayMs: 1000,
    crawlDelayExceeded: false, sitemaps: [], isAllowed: () => false,
  }) };
  const results = await classifyDiscovered(['https://example.com/a'], { scope, robots: failing, seen: new Set() });
  assert.equal(results[0].status, 'blocked');
});
