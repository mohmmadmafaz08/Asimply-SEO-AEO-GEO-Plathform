import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OutboundError } from '../supabase/functions/_shared/outbound.ts';
import { classifyObservation } from '../supabase/functions/_shared/crawl/links/classify.ts';
import { observeLink } from '../supabase/functions/_shared/crawl/links/observe.ts';
import { LINK_CHECK_LIMITS, type LinkObservation } from '../supabase/functions/_shared/crawl/links/types.ts';
import { createCrawlScope } from '../supabase/functions/_shared/crawl/scope.ts';

// One link-check observation: HEAD first, bounded GET fallback, redirects followed hop by hop with
// scope and robots re-checked, the crawl delay between every request, and every request counted.

type Answer = { status: number; location?: string } | Error;
const page = (path: string) => `https://example.com${path}`;

function harness(answers: Record<string, Answer | Answer[]>, options: { blocked?: string[]; budget?: number; delay?: number } = {}) {
  const calls: string[] = [];
  const pauses: number[] = [];
  const counter = new Map<string, number>();
  let begun = 0;
  const run = (path: string) => observeLink({
    url: page(path),
    scope: createCrawlScope('https://example.com/'),
    robotsAllows: async (url) => (options.blocked?.includes(new URL(url).pathname) ? 'blocked' : 'allowed'),
    fetch: async (url, method) => {
      calls.push(`${method} ${new URL(url).pathname}`);
      const key = `${method} ${new URL(url).pathname}`;
      const configured = answers[key] ?? answers[new URL(url).pathname] ?? { status: 200 };
      const n = counter.get(key) ?? 0;
      counter.set(key, n + 1);
      const answer = Array.isArray(configured) ? configured[Math.min(n, configured.length - 1)] : configured;
      if (answer instanceof Error) throw answer;
      return { status: answer.status, location: answer.location ?? null };
    },
    pause: async (ms) => { pauses.push(ms); },
    crawlDelayMs: options.delay ?? 1000,
    beginRequest: async () => {
      begun += 1;
      return options.budget === undefined || begun <= options.budget;
    },
  });
  return { run, calls, pauses, begun: () => begun };
}

const outcome = (observation: LinkObservation) => classifyObservation(observation);

test('a reachable target is one HEAD request', async () => {
  const h = harness({});
  const observation = await h.run('/a');
  assert.equal(outcome(observation), 'reachable');
  assert.deepEqual(h.calls, ['HEAD /a']);
  assert.equal(h.begun(), 1, 'the request was accounted before it was sent');
  assert.deepEqual(h.pauses, [], 'no pause before the first request (the step is preceded by a durable delay)');
});

test('redirects are followed hop by hop within scope, with the crawl delay before each request', async () => {
  const h = harness({ '/old': { status: 301, location: '/mid' }, '/mid': { status: 302, location: 'https://www.example.com/new' } }, { delay: 2000 });
  const observation = await h.run('/old');
  assert.equal(outcome(observation), 'redirected');
  assert.equal(observation.final_url, 'https://www.example.com/new');
  assert.equal(observation.hops, 2);
  assert.deepEqual(h.calls, ['HEAD /old', 'HEAD /mid', 'HEAD /new']);
  assert.deepEqual(h.pauses, [2000, 2000]);
  assert.equal(h.begun(), 3, 'every redirect hop is a counted request');
});

test('HEAD 404 then GET 200: the GET decides, the disagreement is kept as evidence', async () => {
  const h = harness({ 'HEAD /a': { status: 404 }, 'GET /a': { status: 200 } });
  const observation = await h.run('/a');
  assert.equal(outcome(observation), 'reachable');
  assert.deepEqual([observation.method, observation.status, observation.head_status], ['get', 200, 404]);
  assert.deepEqual(h.calls, ['HEAD /a', 'GET /a']);
  assert.equal(h.begun(), 2, 'the fallback is a counted request');
});

test('404 or 410 on HEAD and GET is only a candidate: confirmation needs a second observation', async () => {
  for (const status of [404, 410]) {
    const h = harness({ '/gone': { status } });
    const observation = await h.run('/gone');
    assert.equal(outcome(observation), 'broken_candidate', `HTTP ${status}`);
    assert.deepEqual(h.calls, ['HEAD /gone', 'GET /gone']);
  }
});

test('403, 429, 500 and timeouts are never broken links', async () => {
  const cases: Array<[Answer, string]> = [
    [{ status: 403 }, 'access_restricted'], [{ status: 401 }, 'access_restricted'], [{ status: 429 }, 'rate_limited'],
    [{ status: 500 }, 'temporarily_unreachable'], [{ status: 503 }, 'temporarily_unreachable'],
    [new OutboundError('WEBSITE_TIMEOUT', 'slow'), 'temporarily_unreachable'],
    [new OutboundError('WEBSITE_UNREACHABLE', 'down'), 'temporarily_unreachable'],
    [{ status: 418 }, 'inconclusive'],
  ];
  for (const [answer, expected] of cases) {
    const h = harness({ '/x': answer });
    assert.equal(outcome(await h.run('/x')), expected, JSON.stringify(answer instanceof Error ? answer.message : answer));
  }
  const rateLimited = harness({ '/x': { status: 429 } });
  await rateLimited.run('/x');
  assert.deepEqual(rateLimited.calls, ['HEAD /x'], 'a 429 is respected: no GET fallback');
});

test('redirect loops and too many redirects are inconclusive, not broken', async () => {
  const loop = harness({ '/a': { status: 301, location: '/b' }, '/b': { status: 301, location: '/a' } });
  const looped = await loop.run('/a');
  assert.equal(looped.error, 'REDIRECT_LOOP');
  assert.equal(outcome(looped), 'inconclusive');
  assert.deepEqual(loop.calls, ['HEAD /a', 'HEAD /b'], 'the loop is detected before requesting a URL again');
  const chain = harness(Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`/r${i}`, { status: 301, location: `/r${i + 1}` }])));
  const long = await chain.run('/r0');
  assert.equal(long.error, 'TOO_MANY_REDIRECTS');
  assert.ok(chain.calls.length <= LINK_CHECK_LIMITS.requestsPerObservation);
});

test('a redirect off the site is out of scope and never requested', async () => {
  const h = harness({ '/out': { status: 302, location: 'https://evil.net/landing' } });
  const observation = await h.run('/out');
  assert.equal(outcome(observation), 'out_of_scope');
  assert.deepEqual(h.calls, ['HEAD /out']);
  assert.equal(observation.final_url, 'https://evil.net/landing', 'the refused hop is kept as evidence');
});

test('robots rules are checked for the target and for every redirect hop', async () => {
  const target = harness({}, { blocked: ['/private'] });
  assert.equal(outcome(await target.run('/private')), 'robots_blocked');
  assert.deepEqual(target.calls, []);
  const hop = harness({ '/a': { status: 301, location: '/private' } }, { blocked: ['/private'] });
  assert.equal(outcome(await hop.run('/a')), 'robots_blocked');
  assert.deepEqual(hop.calls, ['HEAD /a']);
});

test('unsafe DNS destinations are a crawler-policy outcome, not a website defect', async () => {
  const h = harness({ '/a': new OutboundError('UNSAFE_DESTINATION', 'private address') });
  assert.equal(outcome(await h.run('/a')), 'out_of_scope');
});

test('an exhausted request budget stops before sending: budget_skipped', async () => {
  const none = harness({}, { budget: 0 });
  assert.equal(outcome(await none.run('/a')), 'budget_skipped');
  assert.deepEqual(none.calls, []);
  const midway = harness({ '/a': { status: 301, location: '/b' } }, { budget: 1 });
  const observation = await midway.run('/a');
  assert.equal(outcome(observation), 'budget_skipped');
  assert.deepEqual(midway.calls, ['HEAD /a']);
});

test('request evidence: HEAD 405, then GET follows the redirect; every request keeps its URL, method and status', async () => {
  const h = harness({ 'HEAD /a': { status: 405 }, 'GET /a': { status: 301, location: '/b?x=1#top' }, 'GET /b': { status: 200 } });
  const observation = await h.run('/a');
  assert.equal(outcome(observation), 'redirected');
  assert.deepEqual(h.calls, ['HEAD /a', 'GET /a', 'GET /b']);
  assert.deepEqual(observation.requests, [
    { method: 'head', url: page('/a'), status: 405, error: null },
    { method: 'get', url: page('/a'), status: 301, error: null },
    { method: 'get', url: page('/b?x=1'), status: 200, error: null },
  ], 'fragments are dropped; in-site query strings are kept');
  assert.equal(observation.final_url, page('/b?x=1'));
});

test('request evidence for loops and off-site redirects; foreign query strings are not stored', async () => {
  const loop = harness({ '/a': { status: 301, location: '/b' }, '/b': { status: 301, location: '/a' } });
  const looped = await loop.run('/a');
  assert.deepEqual(looped.requests.map((r) => `${r.method} ${r.url} ${r.status}`), [`head ${page('/a')} 301`, `head ${page('/b')} 301`]);
  const off = harness({ '/out': { status: 302, location: 'https://user:pw@evil.net/landing?token=secret#x' } });
  const observation = await off.run('/out');
  assert.equal(outcome(observation), 'out_of_scope');
  assert.equal(observation.final_url, 'https://evil.net/landing', 'credentials, query and fragment of a foreign URL are dropped');
  assert.deepEqual(observation.requests.map((r) => r.url), [page('/out')], 'the off-site hop is never requested');
});

test('sensitive query values are redacted in stored evidence; the rest of the URL identity is kept', async () => {
  const h = harness({ '/a': { status: 302, location: '/b?page=2&token=abc123&Session_ID=s9&api_key=k&q=shoes' } });
  const observation = await h.run('/a');
  assert.equal(observation.final_url, page('/b?page=2&token=REDACTED&Session_ID=REDACTED&api_key=REDACTED&q=shoes'));
  assert.equal(observation.requests[1].url, observation.final_url);
  assert.ok(!JSON.stringify(observation).includes('abc123'), 'the secret never reaches the evidence');
});

test('stored observations are bounded', async () => {
  const h = harness({ '/a': { status: 301, location: `/${'x'.repeat(3000)}` } });
  const observation = await h.run('/a');
  assert.ok(JSON.stringify(observation).length <= 16_384);
  assert.ok(observation.requests.length <= LINK_CHECK_LIMITS.requestsPerObservation);
});
