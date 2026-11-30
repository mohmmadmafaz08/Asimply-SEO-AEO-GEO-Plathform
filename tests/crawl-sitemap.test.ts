import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { parseSitemap } from '../supabase/functions/_shared/crawl/sitemap-xml.ts';
import { discoverSitemapUrls } from '../supabase/functions/_shared/crawl/sitemap-discovery.ts';
import { createCrawlScope } from '../supabase/functions/_shared/crawl/scope.ts';
import { createRobotsCache } from '../supabase/functions/_shared/crawl/robots.ts';
import type { CrawlFetcher } from '../supabase/functions/_shared/crawl/config.ts';
import type { VerifiedResponse } from '../supabase/functions/_shared/outbound.ts';

const bytes = (text: string) => new TextEncoder().encode(text);
const urlset = (...locs: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">${
    locs.map((loc) => `<url><loc>${loc}</loc><image:image><image:loc>https://example.com/i.png</image:loc></image:image></url>`).join('')}</urlset>`;
const index = (...locs: string[]) =>
  `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locs.map((loc) => `<sitemap><loc>${loc}</loc></sitemap>`).join('')}</sitemapindex>`;
const LIMITS = { maxBytes: 10 * 1024 * 1024, maxUrlsPerFile: 50_000 };

test('a urlset yields its page locations (not image locations), with XML escapes decoded', async () => {
  const result = await parseSitemap(bytes(urlset('https://example.com/a?x=1&amp;y=2', ' https://example.com/b ',
    'https://example.com/caf&#233;', 'https://example.com/&#x41;')), LIMITS);
  assert.ok(result.ok);
  assert.equal(result.kind, 'urlset');
  assert.deepEqual(result.locs, ['https://example.com/a?x=1&y=2', 'https://example.com/b',
    'https://example.com/café', 'https://example.com/A']);
});

test('a sitemap index yields child sitemap locations; CDATA and a BOM are accepted', async () => {
  const result = await parseSitemap(bytes(`﻿${index('<![CDATA[https://example.com/s1.xml]]>', 'https://example.com/s2.xml.gz')}`), LIMITS);
  assert.ok(result.ok);
  assert.equal(result.kind, 'sitemapindex');
  assert.deepEqual(result.locs, ['https://example.com/s1.xml', 'https://example.com/s2.xml.gz']);
});

test('gzip sitemaps are decompressed', async () => {
  const result = await parseSitemap(gzipSync(Buffer.from(urlset('https://example.com/z'))), LIMITS);
  assert.ok(result.ok);
  assert.deepEqual(result.locs, ['https://example.com/z']);
});

test('a gzip bomb stops at the decompressed size limit', async () => {
  const bomb = gzipSync(Buffer.alloc(30 * 1024 * 1024, 0x20));
  assert.ok(bomb.length < 100 * 1024, 'the compressed bomb is small');
  const started = Date.now();
  const result = await parseSitemap(bomb, LIMITS);
  assert.deepEqual(result, { ok: false, errorCode: 'SITEMAP_TOO_LARGE' });
  assert.ok(Date.now() - started < 5000);
});

test('corrupt gzip and oversized plain XML are rejected', async () => {
  assert.deepEqual(await parseSitemap(Uint8Array.from([0x1f, 0x8b, 0x08, 0x00, 1, 2, 3]), LIMITS),
    { ok: false, errorCode: 'SITEMAP_GZIP_INVALID' });
  assert.deepEqual(await parseSitemap(bytes(urlset('https://example.com/a')), { ...LIMITS, maxBytes: 100 }),
    { ok: false, errorCode: 'SITEMAP_TOO_LARGE' });
});

test('DTDs and entity declarations are refused: billion laughs, external entities, any doctype', async () => {
  const attacks = [
    `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;">]><urlset><url><loc>&lol2;</loc></url></urlset>`,
    `<?xml version="1.0"?><!DOCTYPE urlset [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><urlset><url><loc>&xxe;</loc></url></urlset>`,
    `<!-- c --><!doctype urlset SYSTEM "http://169.254.169.254/latest"><urlset/>`,
    `<urlset><!ENTITY x "y"><url><loc>https://example.com/</loc></url></urlset>`,
  ];
  for (const xml of attacks) {
    assert.deepEqual(await parseSitemap(bytes(xml), LIMITS), { ok: false, errorCode: 'SITEMAP_UNSAFE_XML' }, xml.slice(0, 40));
  }
});

test('undeclared entities are never expanded', async () => {
  const result = await parseSitemap(bytes(urlset('https://example.com/&xxe;')), LIMITS);
  assert.ok(result.ok);
  assert.deepEqual(result.locs, ['https://example.com/&xxe;']);
});

test('malformed XML, unknown roots and deep nesting are rejected without crashing', async () => {
  assert.deepEqual(await parseSitemap(bytes('<urlset><url><loc>x</loc></urlset>'), LIMITS),
    { ok: false, errorCode: 'SITEMAP_INVALID_XML' });
  assert.deepEqual(await parseSitemap(bytes('<html><body>Not found</body></html>'), LIMITS),
    { ok: false, errorCode: 'SITEMAP_UNKNOWN_ROOT' });
  const deep = `<urlset>${'<a>'.repeat(20000)}${'</a>'.repeat(20000)}</urlset>`;
  assert.equal((await parseSitemap(bytes(deep), LIMITS)).ok, false);
});

test('a file with more than the per-file URL limit is truncated and says so', async () => {
  const locs = Array.from({ length: 12 }, (_, i) => `https://example.com/p${i}`);
  const result = await parseSitemap(bytes(urlset(...locs)), { ...LIMITS, maxUrlsPerFile: 10 });
  assert.ok(result.ok);
  assert.equal(result.locs.length, 10);
  assert.equal(result.truncated, true);
});

// Discovery over a fake site ------------------------------------------------------------------
function site(files: Record<string, string | Uint8Array | number>) {
  const fetched: string[] = [];
  const fetcher: CrawlFetcher = async (url) => {
    fetched.push(url);
    const file = files[new URL(url).pathname];
    const status = typeof file === 'number' ? file : file === undefined ? 404 : 200;
    const body = typeof file === 'string' ? bytes(file) : file instanceof Uint8Array ? file : new Uint8Array();
    const response: VerifiedResponse = { status, finalUrl: url, headers: new Headers(), body, redirectChain: [] };
    return response;
  };
  return { fetcher, fetched };
}

const scope = createCrawlScope('https://example.com/');
const DISCOVERY = { maxFiles: 10, maxIndexDepth: 2, maxUrls: 50_000, maxBytes: 10 * 1024 * 1024 };

test('sitemaps from robots.txt are followed through an index, with loops and repeats visited once', async () => {
  const { fetcher, fetched } = site({
    '/robots.txt': 'User-agent: *\nDisallow: /private\nSitemap: https://example.com/index.xml\nSitemap: https://example.com/index.xml',
    '/index.xml': index('https://example.com/a.xml', 'https://example.com/b.xml.gz', 'https://example.com/index.xml'),
    '/a.xml': urlset('https://example.com/1', 'https://example.com/2'),
    '/b.xml.gz': gzipSync(Buffer.from(urlset('https://example.com/2', 'https://example.com/3'))),
  });
  const robots = createRobotsCache(fetcher);
  const result = await discoverSitemapUrls({ seedUrl: 'https://example.com/', scope, robots, fetcher, limits: DISCOVERY });
  assert.deepEqual(result.urls, ['https://example.com/1', 'https://example.com/2', 'https://example.com/2', 'https://example.com/3']);
  assert.deepEqual(fetched.filter((url) => url.endsWith('.xml') || url.endsWith('.gz')),
    ['https://example.com/index.xml', 'https://example.com/a.xml', 'https://example.com/b.xml.gz']);
  assert.deepEqual(result.files.map((file) => [new URL(file.url).pathname, file.status, file.reason ?? null]), [
    ['/index.xml', 'fetched', null], ['/a.xml', 'fetched', null], ['/b.xml.gz', 'fetched', null],
    ['/index.xml', 'skipped', 'duplicate'],
  ]);
});

test('without sitemap lines the default /sitemap.xml is tried; its absence is not an error', async () => {
  const { fetcher } = site({ '/robots.txt': 'User-agent: *\nAllow: /' });
  const result = await discoverSitemapUrls({ seedUrl: 'https://example.com/', scope, robots: createRobotsCache(fetcher), fetcher, limits: DISCOVERY });
  assert.deepEqual(result.urls, []);
  assert.deepEqual(result.files.map((file) => [file.status, file.httpStatus]), [['failed', 404]]);
});

test('out-of-scope, robots-blocked and over-limit sitemaps are skipped and reported', async () => {
  const { fetcher, fetched } = site({
    '/robots.txt': 'User-agent: *\nDisallow: /blocked\nSitemap: https://evil.net/s.xml\nSitemap: https://example.com/blocked.xml\nSitemap: https://example.com/i.xml',
    '/i.xml': index(...Array.from({ length: 4 }, (_, n) => `https://example.com/s${n}.xml`)),
    '/s0.xml': index('https://example.com/deeper.xml'),
    '/s1.xml': urlset('https://example.com/x'),
    '/deeper.xml': index('https://example.com/deepest.xml'),
  });
  const result = await discoverSitemapUrls({ seedUrl: 'https://example.com/', scope, robots: createRobotsCache(fetcher), fetcher,
    limits: { ...DISCOVERY, maxFiles: 4 } });
  const outcome = Object.fromEntries(result.files.map((file) => [new URL(file.url).pathname + ' ' + new URL(file.url).host,
    file.reason ?? file.status]));
  assert.equal(outcome['/s.xml evil.net'], 'out_of_scope');
  assert.equal(outcome['/blocked.xml example.com'], 'blocked');
  assert.equal(outcome['/deeper.xml example.com'], 'depth_limit');
  assert.equal(outcome['/deepest.xml example.com'], undefined);
  assert.equal(outcome['/s3.xml example.com'], 'file_limit');
  assert.equal(result.truncated, true);
  assert.ok(!fetched.some((url) => url.includes('evil.net') || url.includes('blocked.xml')));
});

test('the total URL limit stops discovery and marks it truncated', async () => {
  const { fetcher } = site({
    '/robots.txt': 'Sitemap: https://example.com/a.xml\nSitemap: https://example.com/b.xml',
    '/a.xml': urlset('https://example.com/1', 'https://example.com/2', 'https://example.com/3'),
    '/b.xml': urlset('https://example.com/4'),
  });
  const result = await discoverSitemapUrls({ seedUrl: 'https://example.com/', scope, robots: createRobotsCache(fetcher), fetcher,
    limits: { ...DISCOVERY, maxUrls: 2 } });
  assert.deepEqual(result.urls, ['https://example.com/1', 'https://example.com/2']);
  assert.equal(result.truncated, true);
});

test('when robots.txt is unavailable, no sitemap is fetched', async () => {
  const { fetcher, fetched } = site({ '/robots.txt': 503, '/sitemap.xml': urlset('https://example.com/1') });
  const result = await discoverSitemapUrls({ seedUrl: 'https://example.com/', scope, robots: createRobotsCache(fetcher), fetcher, limits: DISCOVERY });
  assert.deepEqual(result.urls, []);
  assert.deepEqual(fetched, ['https://example.com/robots.txt']);
  assert.equal(result.files[0]?.reason, 'blocked');
});
