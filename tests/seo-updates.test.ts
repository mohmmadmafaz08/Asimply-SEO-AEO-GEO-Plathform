import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { classify, contentHash, docsLink, FeedFormatError, pacificDate, parseFeed, plainText }
  from '../supabase/functions/_shared/seo/updates/parse.ts';
import { FEED_MAX_BYTES, fetchFeed, syncUpdates, type UpdatesStore } from '../supabase/functions/_shared/seo/updates/sync.ts';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/search-updates/incidents-2026-12-14.json', import.meta.url), 'utf8')) as unknown[];

test('the official feed (saved 2026-12-14) parses into 12 classified updates', () => {
  const { items, skipped } = parseFeed(fixture);
  assert.equal(items.length, 12);
  assert.equal(skipped, 0);
  const byId = new Map(items.map((item) => [item.external_id, item]));
  const spam = byId.get('heo3hA3QQ3rnMjqxFW5z')!;
  assert.equal(spam.kind, 'spam_update');
  assert.equal(spam.title, 'December 2026 spam update');
  assert.equal(spam.status, 'completed');
  assert.equal(spam.start_date, '2026-12-08', 'Pacific date of 08:29 UTC');
  assert.equal(spam.end_date, '2026-12-09');
  assert.equal(spam.docs_url, 'https://developers.google.com/search/docs/appearance/spam-updates');
  assert.equal(spam.source_url, 'https://status.search.google.com/incidents/heo3hA3QQ3rnMjqxFW5z');
  assert.match(spam.summary!, /^Released the December 2026 spam update https:\/\/developers\.google\.com/, 'the announcement is the earliest post, links kept as text');
  assert.equal(spam.posts.length, 2);
  assert.ok(spam.posts[0].at < spam.posts[1].at, 'posts in time order');

  const ongoing = byId.get('AXrqxXXdtSjj3672ux7X')!;
  assert.equal(ongoing.kind, 'core_update');
  assert.equal(ongoing.status, 'ongoing');
  assert.equal(ongoing.end_date, null);
  assert.equal(ongoing.ended_at, null);

  const serving = byId.get('TZF4pLmbzFdoBPP6o3iv')!;
  assert.equal(serving.kind, 'serving_incident');
  assert.equal(serving.severity, 'medium');
  assert.equal(serving.status_impact, 'SERVICE_DISRUPTION');
  assert.ok(serving.end_date! >= serving.start_date);

  assert.equal(byId.get('mYbNTqV1ytDc2fA8hUz4')!.kind, 'discover_update');
  const kinds = items.reduce<Record<string, number>>((acc, item) => ({ ...acc, [item.kind]: (acc[item.kind] ?? 0) + 1 }), {});
  assert.deepEqual(kinds, { spam_update: 5, core_update: 5, serving_incident: 1, discover_update: 1 });
});

test('classification uses Google\'s product, never the title alone', () => {
  assert.equal(classify('March core update', ['Ranking']), 'core_update');
  assert.equal(classify('Something about a core update', ['Crawling']), 'crawling_incident', 'an incident mentioning an update is still an incident');
  assert.equal(classify('Indexing issue', ['Indexing']), 'indexing_incident');
  assert.equal(classify('A ranking change', ['Ranking']), 'ranking_update');
  assert.equal(classify('Unknown', []), 'other_incident');
});

test('Pacific dates: an announcement late in the UTC day belongs to the Pacific day before', () => {
  assert.equal(pacificDate('2026-11-24T15:02:00Z'), '2026-11-24');
  assert.equal(pacificDate('2026-11-25T04:00:00Z'), '2026-11-24');
  assert.equal(pacificDate('2026-07-01T06:59:00Z'), '2026-06-30', 'daylight saving time');
});

test('malformed and hostile input: skipped, stripped, never trusted', () => {
  assert.throws(() => parseFeed({ incidents: [] }), FeedFormatError);
  assert.throws(() => parseFeed([{ id: 'x' }, 'nope']), FeedFormatError, 'no valid incident at all means the format changed');
  assert.deepEqual(parseFeed([]), { items: [], skipped: 0 });
  const good = fixture[0] as Record<string, unknown>;
  const parsed = parseFeed([good, { ...good }, { ...good, id: 'bad id!' }, { ...good, id: 'ZZZZ1', begin: 'yesterday' }]);
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.skipped, 3, 'a duplicate, an invalid id and an invalid date are skipped');
  assert.equal(plainText('<b>Hi</b> <script>alert(1)</script> see <https://example.com/x>', 200), 'Hi alert(1) see https://example.com/x');
  assert.equal(docsLink(['see <https://evil.example/docs>', 'and <https://developers.google.com/search/updates>']),
    'https://developers.google.com/search/updates', 'only Google domains become documentation links');
  assert.equal(docsLink(['<https://google.com.evil.example/x>']), null);
});

test('content hash: stable for the same announcement, different after a correction', async () => {
  const [item] = parseFeed([fixture[0]]).items;
  assert.equal(await contentHash(item), await contentHash({ ...item }));
  assert.notEqual(await contentHash(item), await contentHash({ ...item, ended_at: '2026-12-10T00:00:00.000Z' }));
  assert.match(await contentHash(item), /^[0-9a-f]{64}$/);
});

function response(body: string, init: { status?: number; type?: string } = {}) {
  return new Response(body, { status: init.status ?? 200, headers: { 'content-type': init.type ?? 'application/json; charset=utf-8' } });
}

test('fetching: HTTP errors, wrong type, oversize, invalid JSON and changed format have stable codes', async () => {
  const code = async (fetchImpl: () => Promise<Response>) => {
    try {
      await fetchFeed({ fetch: fetchImpl });
      return 'none';
    } catch (error) {
      return (error as { code?: string }).code ?? 'unknown';
    }
  };
  assert.equal(await code(async () => response('', { status: 503 })), 'FEED_HTTP_ERROR');
  assert.equal(await code(async () => response('', { status: 302 })), 'FEED_HTTP_ERROR', 'redirects are not followed');
  assert.equal(await code(async () => response('<html>', { type: 'text/html' })), 'FEED_NOT_JSON');
  assert.equal(await code(async () => response('x'.repeat(FEED_MAX_BYTES + 10))), 'FEED_TOO_LARGE');
  assert.equal(await code(async () => response('{oops')), 'FEED_INVALID_JSON');
  assert.equal(await code(async () => response('{"a":1}')), 'FEED_FORMAT_CHANGED');
  assert.equal(await code(async () => { throw new TypeError('network'); }), 'FEED_UNREACHABLE');
  assert.equal((await fetchFeed({ fetch: async () => response(JSON.stringify(fixture)) })).items.length, 12);
});

function memoryUpdatesStore(lease: boolean) {
  const calls: { stored?: Record<string, unknown>[]; failed?: string } = {};
  const store: UpdatesStore = {
    begin: async () => (lease ? '00000000-0000-4000-8000-000000000001' : null),
    store: async (_source, _token, items) => {
      calls.stored = items;
      return { inserted: items.length, revised: 0, unchanged: 0 };
    },
    fail: async (_source, _token, code) => {
      calls.failed = code;
    },
  };
  return { store, calls };
}

test('ingestion: one at a time, hashes attached, failures recorded without storing anything', async () => {
  const busy = memoryUpdatesStore(false);
  assert.deepEqual(await syncUpdates(busy.store, { fetch: async () => response('[]') }), { status: 'busy' });
  const ok = memoryUpdatesStore(true);
  const outcome = await syncUpdates(ok.store, { fetch: async () => response(JSON.stringify(fixture)) });
  assert.equal(outcome.status, 'succeeded');
  assert.equal(ok.calls.stored?.length, 12);
  assert.match(String(ok.calls.stored?.[0].content_hash), /^[0-9a-f]{64}$/);
  const failed = memoryUpdatesStore(true);
  assert.deepEqual(await syncUpdates(failed.store, { fetch: async () => response('', { status: 500 }) }), { status: 'failed', code: 'FEED_HTTP_ERROR' });
  assert.equal(failed.calls.failed, 'FEED_HTTP_ERROR');
  assert.equal(failed.calls.stored, undefined);
});
