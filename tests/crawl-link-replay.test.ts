import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkLinks } from '../supabase/functions/_shared/crawl/links/step.ts';
import { RUN_ID } from './helpers/site-crawl-fakes.ts';
import { driveLinks, linkCheck, linkHarness, page, smallestGap } from './helpers/link-worker-harness.ts';

// M4.5b review follow-up: durable replay. A step may crash at any point and be retried at once
// (or run twice concurrently); the database state, not the step's local counters, decides what
// remains, and neither a retry nor a duplicate may skip the crawl delay or send after a 429.

/** Crashes the first call of a store operation after it has completed (the step result is lost). */
function crashAfter(h: ReturnType<typeof linkHarness>, operation: string): void {
  let crashed = false;
  const store = h.store as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  const original = store[operation].bind(h.store);
  store[operation] = async (...args: unknown[]) => {
    const value = await original(...args);
    if (!crashed) {
      crashed = true;
      throw new Error(`worker crashed after ${operation}`);
    }
    return value;
  };
}

test('a 429 recorded before a crash stops link verification on replay: no further request', async () => {
  const h = linkHarness({ targets: ['/a', '/b', '/c'], answers: { '/a': { status: 429 } } });
  crashAfter(h, 'recordLinkCheck');
  const result = await driveLinks(h);
  assert.equal(result.outcome, 'succeeded');
  assert.deepEqual(h.statusRequests, ['HEAD /a'], 'the persisted rate limit, not the lost step result, stops requests');
  assert.equal(linkCheck(h, '/a')?.outcome, 'rate_limited');
  assert.deepEqual(['/b', '/c'].map((p) => `${linkCheck(h, p)?.outcome}:${linkCheck(h, p)?.errorCode}`),
    ['unchecked:RATE_LIMITED', 'unchecked:RATE_LIMITED']);
});

test('a retry after sending but before recording still waits the crawl delay', async () => {
  const h = linkHarness({ targets: ['/a'] });
  let crashed = false;
  h.store.beforeOperation = (name) => {
    if (name === 'recordLinkCheck' && !crashed) {
      crashed = true;
      throw new Error('connection reset');
    }
  };
  await driveLinks(h);
  assert.deepEqual(h.statusRequests, ['HEAD /a', 'HEAD /a'], 'the request is repeated (no exactly-once HTTP)');
  assert.ok(smallestGap(h) >= 1000, `requests ${smallestGap(h)} ms apart`);
  assert.equal(linkCheck(h, '/a')?.requests, 2, 'both requests are accounted');
  assert.equal(linkCheck(h, '/a')?.observations.length, 1);
});

test('a crash after accounting but before sending is accounted conservatively and observed once', async () => {
  const h = linkHarness({ targets: ['/a'], crashBeforeSend: [1] });
  await driveLinks(h);
  assert.deepEqual(h.statusRequests, ['HEAD /a']);
  assert.equal(linkCheck(h, '/a')?.requests, 2, 'the uncertain request still counts against the budget');
  assert.equal(linkCheck(h, '/a')?.outcome, 'reachable');
  assert.equal(linkCheck(h, '/a')?.observations.length, 1);
});

test('a crash after recording observations but before returning repeats no target', async () => {
  const h = linkHarness({ targets: ['/a', '/b'] });
  crashAfter(h, 'linkCheckStatus');
  const result = await driveLinks(h);
  assert.equal(result.outcome, 'succeeded');
  assert.deepEqual(h.statusRequests, ['HEAD /a', 'HEAD /b']);
  assert.deepEqual(h.store.linkChecks.map((row) => `${row.outcome}:${row.observations.length}`), ['reachable:1', 'reachable:1']);
});

test('a crash after recording a first 404 still confirms it once, 30 s later', async () => {
  const h = linkHarness({ targets: ['/gone'], answers: { '/gone': { status: 404 } } });
  crashAfter(h, 'linkCheckStatus');
  await driveLinks(h);
  const row = linkCheck(h, '/gone');
  assert.equal(row?.outcome, 'confirmed_broken');
  assert.equal(row?.observations.length, 2);
  assert.ok((row?.observations[1].observedAt ?? 0) - (row?.observations[0].observedAt ?? 0) >= 30_000);
  assert.deepEqual(h.statusRequests, ['HEAD /gone', 'GET /gone', 'HEAD /gone', 'GET /gone']);
});

test('a grant reserves its send window: no other request is authorized until the window and the crawl delay passed', () => {
  const h = linkHarness({ targets: ['/a', '/b'] });
  Object.assign(h.store.run, { status: 'running', stage: 'verifying_links' });
  h.store.links.plan(10);
  const a = h.store.links.claim('worker-a');
  const b = h.store.links.claim('worker-b');
  assert.equal(h.store.links.begin(a!.id, 'worker-a').kind, 'send', 'worker A is authorized at t0, then stalls');
  h.clock.now += 1000;
  const gate = h.store.links.begin(b!.id, 'worker-b');
  assert.equal(gate.kind, 'wait', 'worker B must not send 1 s later: A may still be writing within its window');
  assert.ok(gate.kind === 'wait' && gate.waitMs >= 1000, 'B waits for the rest of A\'s window plus the crawl delay');
});

test('a worker that stalls past its send window does not send; it asks again and the request stays counted', async () => {
  const h = linkHarness({ targets: ['/a'], stallBeforeWrite: { 1: 5000 } });
  await driveLinks(h);
  assert.deepEqual(h.statusRequests, ['HEAD /a'], 'the stalled request was never written');
  assert.equal(linkCheck(h, '/a')?.outcome, 'reachable');
  assert.equal(linkCheck(h, '/a')?.requests, 2, 'the expired authorization is counted conservatively');
});

test('a redirect that ends at a broken page is confirmed and marked as reached through a redirect', async () => {
  const h = linkHarness({ targets: ['/old', '/gone'], answers: { '/old': { status: 301, location: '/missing' }, '/missing': { status: 404 },
    '/gone': { status: 404 } } });
  await driveLinks(h);
  assert.equal(`${linkCheck(h, '/old')?.outcome}:${linkCheck(h, '/old')?.brokenViaRedirect}`, 'confirmed_broken:true');
  assert.equal(`${linkCheck(h, '/gone')?.outcome}:${linkCheck(h, '/gone')?.brokenViaRedirect}`, 'confirmed_broken:false');
});

test('a redirect whose destination changes between observations is never confirmed broken', async () => {
  const h = linkHarness({ targets: ['/moved'], answers: {
    'HEAD /moved': [{ status: 301, location: '/x' }, { status: 301, location: '/y' }], '/x': { status: 404 }, '/y': { status: 404 } } });
  await driveLinks(h);
  assert.equal(`${linkCheck(h, '/moved')?.outcome}:${linkCheck(h, '/moved')?.errorCode}`, 'inconclusive:DESTINATION_CHANGED');
  assert.equal(linkCheck(h, '/moved')?.observations.length, 2, 'both observations are kept');
});

test('two concurrent executions of one step keep observations consistent and respect the crawl delay', async () => {
  // Real clock: both executions run interleaved; the crawl delay is short to keep the test quick.
  const h = linkHarness({ targets: ['/a', '/b', '/gone'], answers: { '/gone': { status: 404 } }, realTime: true });
  Object.assign(h.store.run, { status: 'running', stage: 'verifying_links' });
  h.store.config.crawlDelayMs = 100;
  h.store.robots.push({ origin: 'https://example.com', status: 'not_found', crawlDelayMs: 100, crawlDelayExceeded: false, body: null, sitemaps: [] });
  h.store.links.plan(10);
  const input = { runId: RUN_ID, seedUrl: page('/'), leaseKey: 'inngest-run-1:links-0', crawlDelayMs: 100 };
  const results = await Promise.allSettled([checkLinks(h.deps, input), checkLinks(h.deps, input)]);
  assert.ok(results.some((result) => result.status === 'fulfilled'), 'at least one execution completes');
  for (const row of h.store.linkChecks) {
    assert.equal(row.observations.length, 1, `${row.url} observed once`);
    assert.notEqual(row.errorCode, 'SEND_WINDOW_EXPIRED', 'an unsent request is never recorded as an observation');
  }
  assert.equal(linkCheck(h, '/gone')?.state, 'awaiting_confirmation');
  assert.equal(linkCheck(h, '/a')?.outcome, 'reachable');
  // Sends are 100 ms crawl delay + the 1 s send window of the previous authorization apart at least.
  assert.ok(smallestGap(h) >= 100, `requests ${smallestGap(h)} ms apart`);
});

test('a duplicate execution stalled between authorization and writing never sends inside another request\'s delay', () => {
  // Timeline on one database clock: A is authorized at t0 and could write until t0 + window. No other
  // authorization is possible before t0 + window + delay, so whenever A writes (or gives up), any later
  // request is at least the crawl delay after it.
  const h = linkHarness({ targets: ['/a', '/b'] });
  Object.assign(h.store.run, { status: 'running', stage: 'verifying_links' });
  h.store.links.plan(10);
  const a = h.store.links.claim('worker-a');
  const b = h.store.links.claim('worker-b');
  const t0 = h.clock.now;
  assert.equal(h.store.links.begin(a!.id, 'worker-a').kind, 'send');
  const latestWriteByA = t0 + 1000;
  let firstGrantForB: number | null = null;
  for (let at = t0; at <= t0 + 5000 && firstGrantForB === null; at += 100) {
    h.clock.now = at;
    if (h.store.links.begin(b!.id, 'worker-b').kind === 'send') firstGrantForB = at;
  }
  assert.ok(firstGrantForB !== null && firstGrantForB - latestWriteByA >= 1000, `B granted at +${(firstGrantForB ?? 0) - t0} ms`);
});
