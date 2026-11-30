import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRobotsCache, fetchRobotsPolicy, parseRobotsPolicy } from '../supabase/functions/_shared/crawl/robots.ts';
import type { CrawlFetcher, CrawlRequest } from '../supabase/functions/_shared/crawl/config.ts';
import { OutboundError, type VerifiedResponse } from '../supabase/functions/_shared/outbound.ts';

const ORIGIN = 'https://example.com';
const policy = (text: string) => parseRobotsPolicy(ORIGIN, text);
const allowed = (text: string, path: string) => policy(text).isAllowed(`${ORIGIN}${path}`);

test('RFC 9309: the longest matching rule wins; on a tie Allow wins', () => {
  const rules = 'User-agent: *\nDisallow: /\nAllow: /p\nAllow: /folder\nDisallow: /folder';
  assert.equal(allowed(rules, '/page'), true);
  assert.equal(allowed(rules, '/x'), false);
  assert.equal(allowed(rules, '/folder/a'), true);
});

test('RFC 9309: "*" matches any sequence and "$" anchors the end; the query is part of the path', () => {
  const rules = 'User-agent: *\nDisallow: /*.php$\nDisallow: /fish*\nDisallow: /search?q=';
  assert.equal(allowed(rules, '/index.php'), false);
  assert.equal(allowed(rules, '/index.php?x=1'), true);
  assert.equal(allowed(rules, '/fishing'), false);
  assert.equal(allowed(rules, '/Fish'), true);
  assert.equal(allowed(rules, '/search?q=a'), false);
  assert.equal(allowed(rules, '/search'), true);
});

test('RFC 9309: directives and product tokens are case-insensitive; groups for one agent are merged', () => {
  const rules = 'USER-AGENT: asimplybot\nDISALLOW: /a\n\nUser-agent: other\nDisallow: /\n\nuser-agent: AsimplyBot\ndisallow: /b';
  assert.equal(allowed(rules, '/a'), false);
  assert.equal(allowed(rules, '/b'), false);
  assert.equal(allowed(rules, '/c'), true);
});

test('AsimplyBot, FirecrawlAgent and "*" must all allow: Firecrawl fetches pages and applies FirecrawlAgent rules', () => {
  assert.equal(allowed('User-agent: *\nDisallow: /\n\nUser-agent: AsimplyBot\nAllow: /', '/page'), false);
  assert.equal(allowed('User-agent: AsimplyBot\nDisallow: /private\n\nUser-agent: *\nAllow: /', '/private/x'), false);
  assert.equal(allowed('User-agent: FirecrawlAgent\nDisallow: /\n\nUser-agent: *\nAllow: /', '/page'), false);
  assert.equal(allowed('User-agent: firecrawlagent\nDisallow: /shop', '/shop/a'), false);
  assert.equal(allowed('User-agent: SomeOtherBot\nDisallow: /', '/page'), true);
});

test('the crawl delay also honours the FirecrawlAgent group', () => {
  assert.equal(policy('User-agent: FirecrawlAgent\nCrawl-delay: 7\nAllow: /').crawlDelayMs, 7000);
});

test('a found policy keeps its body so later steps evaluate the same rules', () => {
  assert.equal(policy('User-agent: *\nDisallow: /x').body, 'User-agent: *\nDisallow: /x');
});

test('rules before any user-agent line are ignored; comments, CRLF and a BOM are handled', () => {
  assert.equal(allowed('Disallow: /\nUser-agent: *\nAllow: /', '/x'), true);
  assert.equal(allowed('﻿User-agent: *\r\nDisallow: /secret # comment\r\n', '/secret/1'), false);
  assert.equal(allowed('# only a comment\n', '/x'), true);
});

test('percent-encoding is compared in normalized form; an empty Disallow allows everything', () => {
  assert.equal(allowed('User-agent: *\nDisallow: /%7Euser', '/~user/x'), false);
  assert.equal(allowed('User-agent: *\nDisallow: /caf%C3%A9', '/caf%C3%A9'), false);
  assert.equal(allowed('User-agent: *\nDisallow:', '/anything'), true);
});

test('/robots.txt itself is always allowed; URLs of another origin are never allowed by this file', () => {
  assert.equal(allowed('User-agent: *\nDisallow: /', '/robots.txt'), true);
  assert.equal(policy('User-agent: *\nAllow: /').isAllowed('https://www.example.com/x'), false);
  assert.equal(policy('User-agent: *\nAllow: /').isAllowed('http://example.com/x'), false);
});

test('crawl delay: the stricter of our group and "*", at least 1 s; above 60 s is flagged, not shortened', () => {
  assert.equal(policy('User-agent: *\nCrawl-delay: 5\n\nUser-agent: AsimplyBot\nCrawl-delay: 2\nAllow: /').crawlDelayMs, 5000);
  assert.equal(policy('User-agent: *\nCrawl-delay: 0.2').crawlDelayMs, 1000);
  assert.equal(policy('User-agent: *\nCrawl-delay: soon').crawlDelayMs, 1000);
  const slow = policy('User-agent: *\nCrawl-delay: 120');
  assert.equal(slow.crawlDelayMs, 120000);
  assert.equal(slow.crawlDelayExceeded, true);
});

test('sitemap lines are collected regardless of grouping', () => {
  assert.deepEqual(policy('Sitemap: https://example.com/a.xml\nUser-agent: *\nSitemap: https://example.com/b.xml.gz').sitemaps,
    ['https://example.com/a.xml', 'https://example.com/b.xml.gz']);
});

function fakeFetcher(answer: (url: string, request: CrawlRequest) => VerifiedResponse | Error) {
  const calls: Array<[string, CrawlRequest]> = [];
  const fetcher: CrawlFetcher = async (url, request) => {
    calls.push([url, request]);
    const result = answer(url, request);
    if (result instanceof Error) throw result;
    return result;
  };
  return { fetcher, calls };
}

const response = (status: number, text = ''): VerifiedResponse => ({
  status, finalUrl: `${ORIGIN}/robots.txt`, headers: new Headers({ 'content-type': 'text/plain' }),
  body: new TextEncoder().encode(text), redirectChain: [],
});

test('a found robots.txt is parsed; the request is bounded to 500 KiB and 5 redirects', async () => {
  const { fetcher, calls } = fakeFetcher(() => response(200, 'User-agent: *\nDisallow: /x'));
  const result = await fetchRobotsPolicy(ORIGIN, fetcher);
  assert.equal(result.status, 'found');
  assert.equal(result.isAllowed(`${ORIGIN}/x`), false);
  assert.equal(calls[0][0], `${ORIGIN}/robots.txt`);
  assert.equal(calls[0][1].maxBytes, 500 * 1024);
  assert.equal(calls[0][1].maxRedirects, 5);
});

test('404 and 410 mean no restrictions', async () => {
  for (const status of [404, 410]) {
    const result = await fetchRobotsPolicy(ORIGIN, fakeFetcher(() => response(status)).fetcher);
    assert.equal(result.status, 'not_found');
    assert.equal(result.isAllowed(`${ORIGIN}/anything`), true);
  }
});

test('any other failure fails closed: nothing is allowed and the reason is kept', async () => {
  const cases: Array<[VerifiedResponse | Error, string]> = [
    [response(500), 'ROBOTS_UNAVAILABLE'], [response(503), 'ROBOTS_UNAVAILABLE'], [response(401), 'ROBOTS_UNAVAILABLE'],
    [response(403), 'ROBOTS_UNAVAILABLE'], [response(429), 'ROBOTS_UNAVAILABLE'],
    [new OutboundError('WEBSITE_TIMEOUT', 't'), 'ROBOTS_WEBSITE_TIMEOUT'],
    [new OutboundError('RESPONSE_TOO_LARGE', 't'), 'ROBOTS_RESPONSE_TOO_LARGE'],
    [new OutboundError('UNSAFE_DESTINATION', 't'), 'ROBOTS_UNSAFE_DESTINATION'],
    [new Error('socket hang up'), 'ROBOTS_FETCH_FAILED'],
  ];
  for (const [answer, code] of cases) {
    const result = await fetchRobotsPolicy(ORIGIN, fakeFetcher(() => answer).fetcher);
    assert.equal(result.status, 'error');
    assert.equal(result.errorCode, code);
    assert.equal(result.isAllowed(`${ORIGIN}/`), false);
  }
});

test('the robots cache fetches each origin once and refuses more than four origins', async () => {
  const { fetcher, calls } = fakeFetcher(() => response(404));
  const cache = createRobotsCache(fetcher);
  await cache.policyFor('https://example.com/a');
  await cache.policyFor('https://example.com/b');
  await cache.policyFor('https://www.example.com/');
  assert.equal(calls.length, 2);
  for (const origin of ['http://example.com/', 'http://www.example.com/']) await cache.policyFor(origin);
  const fifth = await cache.policyFor('https://example.com:8443/');
  assert.equal(fifth.status, 'error');
  assert.equal(fifth.errorCode, 'ROBOTS_ORIGIN_LIMIT');
  assert.equal(calls.length, 4);
});
