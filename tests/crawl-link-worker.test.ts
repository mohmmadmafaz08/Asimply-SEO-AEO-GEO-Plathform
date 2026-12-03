import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OutboundError } from '../supabase/functions/_shared/outbound.ts';
import { linkCheckBlocker, linkCheckPlanLimit, RUN_LIMITS } from '../supabase/functions/_shared/crawl/limits.ts';
import { runSiteCrawl, type SiteCrawlResult, type SiteWorkerDeps } from '../supabase/functions/_shared/crawl/site-worker.ts';
import { FakeSiteStore, FakeSteps, htmlPage, RUN_ID, urlset, website } from './helpers/site-crawl-fakes.ts';

// M4.5b link verification inside the site crawl: after fetching, internal link targets that the
// crawl did not assess are checked with our own pinned fetcher, durably spaced and confirmed.

type Answer = { status: number; location?: string } | Error;
const page = (path: string) => `https://example.com${path}`;

type Setup = {
  targets: string[];
  answers?: Record<string, Answer | Answer[]>;
  robots?: string;
  store?: FakeSiteStore;
  /** Clock advance per status request (ms). */
  perRequestMs?: number;
};

function harness(setup: Setup) {
  const store = setup.store ?? new FakeSiteStore();
  store.linkTargets = setup.targets.map(page);
  const clock = { now: 1_000_000 };
  store.now = () => clock.now;
  const steps = new FakeSteps();
  steps.onSleep = (ms) => { clock.now += ms; };
  const site = website({ '/robots.txt': setup.robots ?? 'User-agent: *\nAllow: /' });
  const statusRequests: string[] = [];
  const counts = new Map<string, number>();
  const scraped: string[] = [];
  const deps: SiteWorkerDeps = {
    store,
    createFetcher: () => site.fetcher,
    createStatusFetcher: () => async (url, method) => {
      const key = `${method} ${new URL(url).pathname}`;
      statusRequests.push(key);
      clock.now += setup.perRequestMs ?? 0;
      const configured = setup.answers?.[key] ?? setup.answers?.[new URL(url).pathname] ?? { status: 200 };
      const n = counts.get(key) ?? 0;
      counts.set(key, n + 1);
      const answer = Array.isArray(configured) ? configured[Math.min(n, configured.length - 1)] : configured;
      if (answer instanceof Error) throw answer;
      return { status: answer.status, location: answer.location ?? null };
    },
    scrape: async (url) => {
      scraped.push(url);
      return htmlPage(url);
    },
    assertPublicDestination: async () => undefined,
    extract: async ({ provider }) => ({ page: { final_url: provider.finalUrl, http_status: provider.httpStatus }, links: [] }),
    now: () => clock.now,
    pause: async (ms) => { clock.now += ms; },
  };
  return { store, steps, deps, statusRequests, scraped, clock };
}

async function drive(h: ReturnType<typeof harness>): Promise<SiteCrawlResult> {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      return await runSiteCrawl({ runId: RUN_ID, attempt, instanceId: 'inngest-run-1' }, h.steps, h.deps);
    } catch {
      // A thrown step is retried with the next attempt; completed steps replay from the memo.
    }
  }
  throw new Error('retries exhausted');
}

const check = (h: ReturnType<typeof harness>, path: string) => h.store.linkChecks.find((row) => row.url === page(path));

test('a target answering 404 twice, at least 30 s apart, is confirmed broken', async () => {
  const h = harness({ targets: ['/gone'], answers: { '/gone': { status: 404 } } });
  const result = await drive(h);
  assert.equal(result.outcome, 'succeeded');
  const row = check(h, '/gone');
  assert.equal(row?.outcome, 'confirmed_broken');
  assert.equal(row?.observations.length, 2);
  const [first, second] = row?.observations ?? [];
  assert.ok(second.observedAt - first.observedAt >= 30_000, 'the two observations are at least 30 s apart');
  assert.deepEqual(h.statusRequests, ['HEAD /gone', 'GET /gone', 'HEAD /gone', 'GET /gone']);
  assert.equal(row?.requests, 4, 'every request is accounted, including GET fallbacks');
  assert.ok(h.steps.sleeps.some(([id, ms]) => id.startsWith('link-delay') && ms >= 25_000),
    'the confirmation wait is a durable sleep, not a blocked function');
  assert.equal(h.store.summaryLinkChecks?.confirmed_broken, 1);
});

test('404 then 200 is not a broken link; both observations are kept', async () => {
  // Per method: first HEAD and first GET answer 404; the second HEAD (the confirmation) answers 200.
  const h = harness({ targets: ['/flaky'], answers: { '/flaky': [{ status: 404 }, { status: 200 }] } });
  await drive(h);
  const row = check(h, '/flaky');
  assert.equal(row?.outcome, 'reachable');
  assert.deepEqual(row?.observations.map((o) => o.outcome), ['broken_candidate', 'reachable']);
});

test('cancellation during the confirmation wait stops before the second observation', async () => {
  const h = harness({ targets: ['/gone', '/other'], answers: { '/gone': { status: 404 } } });
  h.store.beforeOperation = (name) => {
    if (name === 'claimLinkCheck' && h.store.linkChecks.some((row) => row.state === 'awaiting_confirmation')
      && h.store.linkChecks.every((row) => row.state !== 'pending')) void h.store.cancel();
  };
  const result = await drive(h);
  assert.equal(result.outcome, 'ended');
  assert.equal(h.store.run.errorCode, 'RUN_CANCELLED');
  assert.deepEqual(h.statusRequests.filter((r) => r.endsWith('/gone')), ['HEAD /gone', 'GET /gone'], 'no second observation');
  assert.equal(`${check(h, '/gone')?.outcome}:${check(h, '/gone')?.errorCode}`, 'unchecked:RUN_ENDED',
    'an unconfirmed candidate is never reported as broken, and run end leaves no check open');
  assert.equal(check(h, '/gone')?.observations.length, 1, 'the first observation is kept');
});

test('a link step retried after a crash checks the same target and records it once', async () => {
  const h = harness({ targets: ['/a'] });
  let crashed = false;
  h.store.beforeOperation = (name) => {
    if (name === 'recordLinkCheck' && !crashed) {
      crashed = true;
      throw new Error('connection reset');
    }
  };
  const result = await drive(h);
  assert.equal(result.outcome, 'succeeded');
  const row = check(h, '/a');
  assert.equal(row?.outcome, 'reachable');
  assert.equal(row?.observations.length, 1, 'recorded once');
  assert.equal(row?.requests, 2, 'the request sent before the crash is still accounted');
  assert.deepEqual(h.statusRequests, ['HEAD /a', 'HEAD /a']);
});

test('replaying the finished run sends no link request and records nothing twice', async () => {
  const h = harness({ targets: ['/a', '/b'] });
  await drive(h);
  const before = { requests: h.statusRequests.length, observations: h.store.linkChecks.map((r) => r.observations.length) };
  await drive(h);
  assert.deepEqual({ requests: h.statusRequests.length, observations: h.store.linkChecks.map((r) => r.observations.length) }, before);
});

test('the run request limit stops link checks: remaining targets are budget_skipped', async () => {
  const store = new FakeSiteStore();
  store.linkRequestLimit = 1;
  const h = harness({ store, targets: ['/a', '/b'] });
  await drive(h);
  assert.equal(check(h, '/a')?.outcome, 'reachable');
  assert.equal(check(h, '/b')?.outcome, 'budget_skipped');
  assert.deepEqual(h.statusRequests, ['HEAD /a']);
});

test('time running out leaves the remaining targets budget_skipped and the run succeeds', async () => {
  const h = harness({ targets: ['/a', '/b', '/c', '/d'], perRequestMs: 40 * 60_000 });
  const result = await drive(h);
  assert.equal(result.outcome, 'succeeded');
  const outcomes = h.store.linkChecks.map((row) => `${row.outcome}:${row.errorCode ?? ''}`);
  assert.ok(outcomes.includes('budget_skipped:TIME_LIMIT'), outcomes.join(', '));
  assert.ok(h.store.linkChecks.every((row) => row.state === 'done'), 'nothing is left open');
});

test('step and time limits for link checks are planned and enforced with worst-case costs', () => {
  assert.equal(linkCheckBlocker({ stepsUsed: RUN_LIMITS.maxSteps - RUN_LIMITS.finalizeSteps - 1, elapsedMs: 0, waitMs: 1000 }), 'step_limit');
  assert.equal(linkCheckBlocker({ stepsUsed: 10, elapsedMs: RUN_LIMITS.finishTimeoutMs - 60_000, waitMs: 1000 }), 'time_limit');
  assert.equal(linkCheckBlocker({ stepsUsed: 10, elapsedMs: 0, waitMs: 1000 }), null);
  assert.equal(linkCheckPlanLimit({ stepsUsed: 10, elapsedMs: 0, crawlDelayMs: 1000, configured: 200 }), 200);
  assert.equal(linkCheckPlanLimit({ stepsUsed: 10, elapsedMs: 0, crawlDelayMs: 1000, configured: 50 }), 50);
  assert.ok(linkCheckPlanLimit({ stepsUsed: 900, elapsedMs: 0, crawlDelayMs: 1000, configured: 200 }) < 30,
    'few steps left: few targets planned (room is kept for confirmations)');
  assert.equal(linkCheckPlanLimit({ stepsUsed: 10, elapsedMs: 0, crawlDelayMs: 20_000, configured: 200 }), 0,
    'a crawl delay too long for in-step pauses plans no link checks');
});

test('a 429 stops link verification politely; untried targets stay unchecked', async () => {
  const h = harness({ targets: ['/a', '/b', '/c'], answers: { '/a': { status: 429 } } });
  await drive(h);
  assert.equal(check(h, '/a')?.outcome, 'rate_limited');
  assert.deepEqual(h.store.linkChecks.filter((row) => row.url !== page('/a')).map((row) => `${row.outcome}:${row.errorCode}`),
    ['unchecked:RATE_LIMITED', 'unchecked:RATE_LIMITED']);
  assert.deepEqual(h.statusRequests, ['HEAD /a']);
});

test('a crawl delay too long for in-step pauses leaves every target unchecked without requests', async () => {
  const h = harness({ targets: ['/a'], robots: 'User-agent: *\nCrawl-delay: 20' });
  await drive(h);
  assert.equal(`${check(h, '/a')?.outcome}:${check(h, '/a')?.errorCode}`, 'unchecked:CRAWL_DELAY_TOO_LONG');
  assert.deepEqual(h.statusRequests, []);
});

test('link checks never use the page provider; step outputs stay small', async () => {
  const h = harness({ targets: ['/a', '/gone'], answers: { '/gone': { status: 410 }, '/a': new OutboundError('WEBSITE_TIMEOUT', 'slow') } });
  await drive(h);
  assert.deepEqual(h.scraped, [page('/')], 'only the crawled page used the provider');
  assert.equal(check(h, '/a')?.outcome, 'temporarily_unreachable');
  for (const [id, json] of h.steps.memo) assert.ok(json.length <= 1024, `${id} returned ${json.length} bytes`);
});
