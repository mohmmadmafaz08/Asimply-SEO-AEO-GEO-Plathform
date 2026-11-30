import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FirecrawlApiError } from '../supabase/functions/_shared/firecrawl-errors.ts';
import { firecrawlBaseUrl } from '../supabase/functions/_shared/firecrawl-endpoint.ts';
import { classifyProviderError, successUsage } from '../supabase/functions/_shared/crawl/provider.ts';
import { attemptBlocker, plannedPageLimit, RUN_LIMITS } from '../supabase/functions/_shared/crawl/limits.ts';

test('the planned page limit is the smallest of the run limit, the ceiling, step capacity and time capacity', () => {
  assert.deepEqual(plannedPageLimit({ pageLimit: 10, crawlDelayMs: 1000, elapsedMs: 0 }), { limit: 10, boundBy: 'page_limit' });
  assert.deepEqual(plannedPageLimit({ pageLimit: 500, crawlDelayMs: 1000, elapsedMs: 0 }), { limit: 300, boundBy: 'ceiling' });
  const slow = plannedPageLimit({ pageLimit: 300, crawlDelayMs: 60_000, elapsedMs: 0 });
  assert.equal(slow.boundBy, 'time');
  assert.ok(slow.limit < 100 && slow.limit > 0);
  assert.equal(plannedPageLimit({ pageLimit: 300, crawlDelayMs: 1000, elapsedMs: RUN_LIMITS.finishTimeoutMs }).limit, 0);
});

test('step capacity keeps room for finalization and recovery within 1,000 steps', () => {
  const attempts = (RUN_LIMITS.maxSteps - RUN_LIMITS.fixedSteps - RUN_LIMITS.finalizeSteps - RUN_LIMITS.recoverySteps)
    / RUN_LIMITS.stepsPerAttempt;
  assert.ok(attempts >= RUN_LIMITS.pageCeiling, 'the ceiling fits the step budget');
  assert.equal(attemptBlocker({ stepsUsed: RUN_LIMITS.maxSteps - RUN_LIMITS.finalizeSteps - 1, elapsedMs: 0, crawlDelayMs: 1000 }), 'step_limit');
  assert.equal(attemptBlocker({ stepsUsed: 10, elapsedMs: 0, crawlDelayMs: 1000 }), null);
  assert.equal(attemptBlocker({ stepsUsed: 10, elapsedMs: RUN_LIMITS.finishTimeoutMs - RUN_LIMITS.finalizeReserveMs, crawlDelayMs: 1000 }),
    'time_limit');
});

test('provider errors are classified as provider-wide, transient or page-specific, with an honest credit basis', () => {
  const error = (code: ConstructorParameters<typeof FirecrawlApiError>[0], retryAfter?: string) =>
    new FirecrawlApiError(code, code, 502, retryAfter);
  assert.deepEqual(classifyProviderError(error('FIRECRAWL_INVALID_API_KEY')),
    { scope: 'provider', code: 'FIRECRAWL_INVALID_API_KEY', usage: { outcome: 'failed', credits: 0, basis: 'estimated' } });
  assert.equal(classifyProviderError(error('FIRECRAWL_CREDITS_EXHAUSTED'))?.scope, 'provider');
  assert.equal(classifyProviderError(error('FIRECRAWL_FORBIDDEN'))?.scope, 'provider');
  assert.deepEqual(classifyProviderError(error('FIRECRAWL_RATE_LIMITED', '20')),
    { scope: 'transient', code: 'FIRECRAWL_RATE_LIMITED', retryAfterMs: 20_000, usage: { outcome: 'failed', credits: 0, basis: 'estimated' } });
  assert.equal(classifyProviderError(error('FIRECRAWL_RATE_LIMITED', '9999'))?.retryAfterMs, 60_000);
  assert.deepEqual(classifyProviderError(error('FIRECRAWL_UPSTREAM_ERROR'))?.usage, { outcome: 'failed', credits: null, basis: 'unknown' });
  assert.deepEqual(classifyProviderError(error('FIRECRAWL_TIMEOUT'))?.usage, { outcome: 'unknown', credits: null, basis: 'unknown' });
  assert.deepEqual(classifyProviderError(error('FIRECRAWL_NETWORK_ERROR'))?.usage, { outcome: 'unknown', credits: null, basis: 'unknown' });
  assert.deepEqual(classifyProviderError(error('FIRECRAWL_SCRAPE_FAILED')),
    { scope: 'page', code: 'FIRECRAWL_SCRAPE_FAILED', usage: { outcome: 'failed', credits: 0, basis: 'estimated' } });
  assert.equal(classifyProviderError(new Error('boom')), null);
});

test('a successful scrape reports credits when Firecrawl does, and estimates one credit when it does not', () => {
  assert.deepEqual(successUsage(2), { outcome: 'succeeded', credits: 2, basis: 'reported' });
  assert.deepEqual(successUsage(null), { outcome: 'succeeded', credits: 1, basis: 'estimated' });
});

test('the Firecrawl endpoint is https; plain http is allowed only for a local fake provider', () => {
  assert.equal(firecrawlBaseUrl(undefined), 'https://api.firecrawl.dev');
  assert.equal(firecrawlBaseUrl(''), 'https://api.firecrawl.dev');
  assert.equal(firecrawlBaseUrl('https://firecrawl.internal.example/'), 'https://firecrawl.internal.example');
  assert.equal(firecrawlBaseUrl('http://host.docker.internal:8787'), 'http://host.docker.internal:8787');
  assert.equal(firecrawlBaseUrl('http://127.0.0.1:8787'), 'http://127.0.0.1:8787');
  for (const bad of ['http://firecrawl.example.com', 'ftp://x', 'https://user:p@x.example', 'not a url']) {
    assert.throws(() => firecrawlBaseUrl(bad), bad);
  }
});
