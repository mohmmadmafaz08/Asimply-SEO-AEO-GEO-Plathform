import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dataForSeoBaseUrl, dataForSeoConfig } from '../supabase/functions/_shared/dataforseo/endpoint.ts';
import { DataForSeoApiError, dataForSeoError } from '../supabase/functions/_shared/dataforseo/errors.ts';
import { type DataForSeoEnvelope, dataForSeoRequest, MAX_ATTEMPTS } from '../supabase/functions/_shared/dataforseo/request.ts';

const env = (values: Record<string, string>) => (name: string) => values[name];
const config = dataForSeoConfig(env({ DATAFORSEO_LOGIN: 'user', DATAFORSEO_PASSWORD: 'pass' }));
const task = (status = 20000, cost = 0.0006, result: unknown[] | null = [{ keyword: 'web design' }]) =>
  ({ id: 't1', status_code: status, status_message: 'x', cost, result });
const envelope = (status = 20000, tasks = [task()]) => ({ version: '0.1', status_code: status, status_message: 'x', cost: 0.0006, tasks });

function fakeFetch(answers: Array<{ status?: number; body: unknown } | Error>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const answer = answers[Math.min(calls.length - 1, answers.length - 1)];
    if (answer instanceof Error) throw answer;
    return new Response(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body), { status: answer.status ?? 200 });
  };
  return { calls, fetchImpl: fetchImpl as unknown as typeof fetch };
}

const deps = (fetchImpl: typeof fetch) => ({
  fetch: fetchImpl,
  parse: (value: unknown) => {
    const v = value as DataForSeoEnvelope;
    if (typeof v?.status_code !== 'number' || !Array.isArray(v.tasks)) throw new Error('invalid');
    return v;
  },
  sleep: async () => {},
});

test('configuration: not configured without both credentials; production, sandbox and local fake URLs', () => {
  assert.deepEqual(dataForSeoConfig(env({})), { configured: false });
  assert.deepEqual(dataForSeoConfig(env({ DATAFORSEO_LOGIN: 'user' })), { configured: false });
  assert.ok(config.configured && config.authorization === `Basic ${btoa('user:pass')}` && !config.sandbox);
  assert.equal(dataForSeoBaseUrl(undefined), 'https://api.dataforseo.com/v3');
  const sandbox = dataForSeoConfig(env({ DATAFORSEO_LOGIN: 'u', DATAFORSEO_PASSWORD: 'p', DATAFORSEO_API_URL: 'sandbox' }));
  assert.ok(sandbox.configured && sandbox.sandbox && sandbox.baseUrl === 'https://sandbox.dataforseo.com/v3');
  assert.equal(dataForSeoBaseUrl('http://127.0.0.1:8789/v3/'), 'http://127.0.0.1:8789/v3');
  for (const bad of ['http://example.com/v3', 'https://u:p@api.dataforseo.com', 'ftp://x', 'nope']) {
    assert.throws(() => dataForSeoBaseUrl(bad), /DATAFORSEO_API_URL/, bad);
  }
});

test('documented status codes are classified, and only refusals are retryable', () => {
  const cases: Array<[number, string, boolean]> = [
    [401, 'DATAFORSEO_INVALID_CREDENTIALS', false], [40100, 'DATAFORSEO_INVALID_CREDENTIALS', false],
    [40104, 'DATAFORSEO_ACCESS_DENIED', false], [40207, 'DATAFORSEO_ACCESS_DENIED', false],
    [402, 'DATAFORSEO_INSUFFICIENT_FUNDS', false], [40210, 'DATAFORSEO_INSUFFICIENT_FUNDS', false],
    [40203, 'DATAFORSEO_COST_LIMIT', false], [40202, 'DATAFORSEO_RATE_LIMITED', true], [40209, 'DATAFORSEO_RATE_LIMITED', true],
    [40501, 'DATAFORSEO_INVALID_REQUEST', false], [404, 'DATAFORSEO_INVALID_REQUEST', false],
    [500, 'DATAFORSEO_UPSTREAM_ERROR', true], [50000, 'DATAFORSEO_UPSTREAM_ERROR', false], [50401, 'DATAFORSEO_UPSTREAM_ERROR', false],
  ];
  for (const [status, code, retryable] of cases) {
    const error = dataForSeoError(status);
    assert.equal(error.code, code, String(status));
    assert.equal(error.retryable, retryable, String(status));
    assert.ok(!error.message.includes('pass'), 'no credentials in messages');
  }
});

test('a successful call sends Basic auth and the task array, and returns cost and task outcomes', async () => {
  const { calls, fetchImpl } = fakeFetch([{ body: envelope(20000, [task(), task(40501, 0, null)]) }]);
  const response = await dataForSeoRequest(config, { method: 'POST', path: '/keywords_data/x/live', tasks: [{ keywords: ['a'] }] }, deps(fetchImpl));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.dataforseo.com/v3/keywords_data/x/live');
  assert.equal((calls[0].init.headers as Record<string, string>).authorization, `Basic ${btoa('user:pass')}`);
  assert.equal(calls[0].init.body, JSON.stringify([{ keywords: ['a'] }]));
  assert.equal(response.cost, 0.0006);
  assert.deepEqual(response.tasks[0], { id: 't1', ok: true, cost: 0.0006, result: [{ keyword: 'web design' }] });
  assert.ok(!response.tasks[1].ok && response.tasks[1].error.code === 'DATAFORSEO_INVALID_REQUEST');
});

test('not configured never calls the network', async () => {
  const { calls, fetchImpl } = fakeFetch([{ body: envelope() }]);
  await assert.rejects(dataForSeoRequest({ configured: false }, { method: 'GET', path: 'appendix/user_data' }, deps(fetchImpl)),
    (error: DataForSeoApiError) => error.code === 'DATAFORSEO_NOT_CONFIGURED');
  assert.equal(calls.length, 0);
});

test('a rate-limited call is retried within the bound; a failure in the body is not', async () => {
  const limited = fakeFetch([{ body: envelope(40202, []) }, { body: envelope() }]);
  const response = await dataForSeoRequest(config, { method: 'GET', path: 'appendix/user_data' }, deps(limited.fetchImpl));
  assert.equal(limited.calls.length, 2);
  assert.ok(response.tasks[0].ok);

  const always = fakeFetch([{ body: envelope(40202, []) }]);
  await assert.rejects(dataForSeoRequest(config, { method: 'GET', path: 'p' }, deps(always.fetchImpl)), /rate limit/);
  assert.equal(always.calls.length, MAX_ATTEMPTS);

  const internal = fakeFetch([{ body: envelope(50000, []) }]);
  await assert.rejects(dataForSeoRequest(config, { method: 'GET', path: 'p' }, deps(internal.fetchImpl)), /DataForSEO failed/);
  assert.equal(internal.calls.length, 1);
});

test('HTTP errors, network errors and invalid bodies are classified without retrying billable ambiguity', async () => {
  const unauthorized = fakeFetch([{ status: 401, body: 'Unauthorized' }]);
  await assert.rejects(dataForSeoRequest(config, { method: 'GET', path: 'p' }, deps(unauthorized.fetchImpl)),
    (error: DataForSeoApiError) => error.code === 'DATAFORSEO_INVALID_CREDENTIALS');
  const network = fakeFetch([new TypeError('fetch failed')]);
  await assert.rejects(dataForSeoRequest(config, { method: 'POST', path: 'p', tasks: [] }, deps(network.fetchImpl)),
    (error: DataForSeoApiError) => error.code === 'DATAFORSEO_NETWORK_ERROR');
  assert.equal(network.calls.length, 1);
  const garbage = fakeFetch([{ body: '<html>maintenance</html>' }]);
  await assert.rejects(dataForSeoRequest(config, { method: 'GET', path: 'p' }, deps(garbage.fetchImpl)),
    (error: DataForSeoApiError) => error.code === 'DATAFORSEO_INVALID_RESPONSE');
  const serverError = fakeFetch([{ status: 500, body: 'oops' }, { body: envelope() }]);
  await dataForSeoRequest(config, { method: 'GET', path: 'p' }, deps(serverError.fetchImpl));
  assert.equal(serverError.calls.length, 2);
});
