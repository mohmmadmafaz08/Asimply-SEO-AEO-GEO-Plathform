import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firecrawlHttpError } from '../supabase/functions/_shared/firecrawl-errors.ts';

test('classifies invalid Firecrawl credentials without exposing them', () => {
  const error = firecrawlHttpError(401);

  assert.equal(error.code, 'FIRECRAWL_INVALID_API_KEY');
  assert.equal(error.httpStatus, 502);
  assert.match(error.message, /FIRECRAWL_API_KEY/);
  assert.doesNotMatch(error.message, /fc-/);
});

test('preserves rate-limit retry information', () => {
  const error = firecrawlHttpError(429, '30');

  assert.equal(error.code, 'FIRECRAWL_RATE_LIMITED');
  assert.equal(error.httpStatus, 429);
  assert.equal(error.retryAfter, '30');
});

test('maps other upstream failures to a service error', () => {
  const error = firecrawlHttpError(503);

  assert.equal(error.code, 'FIRECRAWL_UPSTREAM_ERROR');
  assert.equal(error.httpStatus, 502);
});
