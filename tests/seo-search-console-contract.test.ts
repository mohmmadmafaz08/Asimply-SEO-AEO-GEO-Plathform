import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GoogleApiError } from '../supabase/functions/_shared/seo/google/http.ts';
import { SearchConsoleClient } from '../supabase/functions/_shared/seo/google/search-console.ts';
import { evaluateProperties, matchProperty, propertyType } from '../supabase/functions/_shared/seo/property-match.ts';

function client(body: unknown, status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const deps = {
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(body), { status });
    }) as unknown as typeof fetch,
    sleep: async () => {},
  };
  return { calls, api: new SearchConsoleClient(deps, 'https://www.googleapis.com/webmasters/v3', 'access-token') };
}

const QUERY = { startDate: '2026-11-01', endDate: '2026-11-02', dimensions: ['date', 'query'] as ('date' | 'query')[], type: 'web' as const,
  rowLimit: 25_000, startRow: 0, dataState: 'final' as const };

test('sites.list: parses entries, sends the bearer token, empty list when none', async () => {
  const { api, calls } = client({ siteEntry: [{ siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' }] });
  assert.deepEqual(await api.listSites(), [{ siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' }]);
  assert.equal(calls[0].url, 'https://www.googleapis.com/webmasters/v3/sites');
  assert.equal((calls[0].init.headers as Record<string, string>).authorization, 'Bearer access-token');
  assert.deepEqual(await client({}).api.listSites(), []);
  await assert.rejects(client({ siteEntry: [{ siteUrl: 5 }] }).api.listSites(), GoogleApiError);
});

test('searchAnalytics.query: encoded property, request body, rounding and position', async () => {
  const { api, calls } = client({
    rows: [{ keys: ['2026-11-01', 'web design'], clicks: 3.0, impressions: 120.0, ctr: 0.025, position: 4.2 },
      { keys: ['2026-11-02', 'seo'], clicks: 0, impressions: 1, position: 0 }],
    responseAggregationType: 'byProperty', metadata: { first_incomplete_date: '2026-11-03' },
  });
  const result = await api.query('sc-domain:example.com', QUERY);
  assert.equal(calls[0].url, 'https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aexample.com/searchAnalytics/query');
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), QUERY);
  assert.deepEqual(result.rows[0], { keys: ['2026-11-01', 'web design'], clicks: 3, impressions: 120, position: 4.2 });
  assert.equal(result.rows[1].position, null, 'a position below 1 is not a position');
  assert.equal(result.firstIncompleteDate, '2026-11-03');
  assert.equal(result.aggregation, 'byProperty');
  const empty = await client({}).api.query('https://example.com/', QUERY);
  assert.deepEqual(empty.rows, []);
});

test('searchAnalytics.query: rows must match the requested dimensions and metrics must be valid', async () => {
  await assert.rejects(client({ rows: [{ keys: ['2026-11-01'], clicks: 1, impressions: 2 }] }).api.query('sc-domain:a.com', QUERY),
    (error: GoogleApiError) => error.code === 'GOOGLE_INVALID_RESPONSE');
  await assert.rejects(client({ rows: [{ keys: ['2026-11-01', 'x'], clicks: -1, impressions: 2 }] }).api.query('sc-domain:a.com', QUERY),
    GoogleApiError);
  await assert.rejects(client({ error: { errors: [{ reason: 'forbidden' }] } }, 403).api.query('sc-domain:a.com', QUERY),
    (error: GoogleApiError) => error.code === 'GOOGLE_PERMISSION_DENIED');
});

test('property types and conservative matching', () => {
  assert.equal(propertyType('sc-domain:example.com'), 'domain');
  assert.equal(propertyType('https://www.example.com/'), 'url_prefix');
  assert.equal(propertyType('ftp://example.com/'), null);
  const site = 'https://www.example.com/';
  assert.equal(matchProperty('sc-domain:example.com', site).match, 'exact');
  assert.equal(matchProperty('sc-domain:www.example.com', site).match, 'exact');
  assert.equal(matchProperty('sc-domain:shop.example.com', site).match, 'none');
  assert.equal(matchProperty('sc-domain:notexample.com', site).match, 'none');
  assert.equal(matchProperty('https://www.example.com/', site).match, 'exact');
  assert.equal(matchProperty('http://www.example.com/', site).match, 'partial');
  assert.equal(matchProperty('https://www.example.com/blog/', site).match, 'partial');
  assert.equal(matchProperty('https://example.com/', site).match, 'none');
});

test('only verified, matching properties are selectable; exact matches first', () => {
  const evaluated = evaluateProperties([
    { siteUrl: 'https://other.com/', permissionLevel: 'siteOwner' },
    { siteUrl: 'http://www.example.com/', permissionLevel: 'siteFullUser' },
    { siteUrl: 'sc-domain:example.com', permissionLevel: 'siteRestrictedUser' },
    { siteUrl: 'https://www.example.com/', permissionLevel: 'siteUnverifiedUser' },
  ], 'https://www.example.com/');
  assert.deepEqual(evaluated.map((item) => [item.siteUrl, item.match, item.selectable]), [
    ['sc-domain:example.com', 'exact', true],
    ['http://www.example.com/', 'partial', true],
    ['https://www.example.com/', 'exact', false],
    ['https://other.com/', 'none', false],
  ]);
  assert.match(evaluated[2].note, /not verified/);
});
