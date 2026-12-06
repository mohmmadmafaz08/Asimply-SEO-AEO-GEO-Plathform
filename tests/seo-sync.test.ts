import assert from 'node:assert/strict';
import { test } from 'node:test';
import { googleConfig } from '../supabase/functions/_shared/seo/google/config.ts';
import { addDays, finalThrough, INITIAL_DAYS, MAX_HISTORY_DAYS, pacificToday, syncWindow } from '../supabase/functions/_shared/seo/sync/plan.ts';
import type { DimensionRow, FetchedDay, SyncStore, TotalRow } from '../supabase/functions/_shared/seo/sync/types.ts';
import { SyncError } from '../supabase/functions/_shared/seo/sync/types.ts';
import { runGscSync, type SyncDeps } from '../supabase/functions/_shared/seo/sync/worker.ts';
import { encryptToken, importTokenKey, tokenContext, toPgBytea } from '../supabase/functions/_shared/seo/token-crypto.ts';

const KEY = Buffer.alloc(32, 3).toString('base64');
const NOW = Date.parse('2026-12-06T12:00:00Z');
const config = googleConfig((name) => ({ GOOGLE_OAUTH_CLIENT_ID: 'id', GOOGLE_OAUTH_CLIENT_SECRET: 'secret',
  GOOGLE_OAUTH_REDIRECT_URI: 'http://localhost:3000/cb', INTEGRATION_ENCRYPTION_KEY: KEY } as Record<string, string>)[name])!;

test('plan: Pacific day, initial window, incremental window and history cap', () => {
  assert.equal(pacificToday(Date.parse('2026-12-06T07:59:00Z')), '2026-12-05');
  assert.equal(pacificToday(Date.parse('2026-12-06T08:00:00Z')), '2026-12-06');
  const initial = syncWindow(NOW, null)!;
  assert.equal(initial.end, '2026-12-05');
  assert.equal(initial.start, addDays('2026-12-05', -(INITIAL_DAYS - 1)));
  assert.deepEqual(syncWindow(NOW, '2026-12-01'), { start: '2026-12-02', end: '2026-12-05' });
  assert.equal(syncWindow(NOW, '2026-12-05'), null, 'nothing new to fetch');
  assert.equal(syncWindow(NOW, '2020-01-01')!.start, addDays('2026-12-05', -(MAX_HISTORY_DAYS - 1)));
});

test('plan: final boundary from first_incomplete_date, then data, then the typical delay', () => {
  const window = { start: '2026-11-01', end: '2026-12-05' };
  assert.equal(finalThrough(window, '2026-12-03', ['2026-12-04']), '2026-12-02');
  assert.equal(finalThrough(window, null, ['2026-11-30', '2026-12-01']), '2026-12-01');
  assert.equal(finalThrough(window, null, []), '2026-12-02');
  assert.equal(finalThrough({ start: '2026-12-04', end: '2026-12-05' }, '2026-12-04', []), null);
  assert.equal(finalThrough(window, '2027-01-01', []), '2026-12-05');
});

type Memory = { totals: Map<string, TotalRow>; rows: Map<string, DimensionRow>; days: Map<string, FetchedDay>; status: string;
  failure: string | null; connection: string; progress: { requests: number; rows: number } };

async function setup(overrides: { googleError?: { status: number; body: unknown }; lastFetched?: string | null } = {}) {
  const key = await importTokenKey(KEY);
  const sealed = await encryptToken(key, 'stored-refresh-token', tokenContext('conn-1', 'project-1'));
  const memory: Memory = { totals: new Map(), rows: new Map(), days: new Map(), status: 'queued', failure: null, connection: 'active',
    progress: { requests: 0, rows: 0 } };
  const run = { id: 'run-1', projectId: 'project-1', organizationId: 'org-1', connectionId: 'conn-1', status: 'queued' };
  const store: SyncStore = {
    loadRun: async () => ({ ...run, status: memory.status }),
    loadConnection: async () => ({ id: 'conn-1', projectId: 'project-1', status: memory.connection, propertyUrl: 'sc-domain:example.com',
      ciphertext: memory.connection === 'active' ? toPgBytea(sealed.ciphertext) : null, nonce: toPgBytea(sealed.nonce), keyVersion: 1 }),
    lastFetchedDay: async (_project, type) => (type === 'web' ? overrides.lastFetched ?? null : '2026-12-05'),
    markRunning: async () => { memory.status = 'running'; },
    saveTotals: async (_run, type, rows) => { for (const row of rows) memory.totals.set(`${type}|${row.date}`, row); },
    saveRows: async (_run, type, rows) => {
      for (const row of rows) memory.rows.set(`${type}|${row.dimension}|${row.date}|${row.key}|${row.key2 ?? ''}`, row);
    },
    saveFetchedDays: async (_run, type, days) => { for (const day of days) memory.days.set(`${type}|${day.dimensionSet}|${day.date}`, day); },
    addProgress: async (_id, requests, rows) => { memory.progress.requests += requests; memory.progress.rows += rows; },
    succeed: async () => { memory.status = 'succeeded'; },
    fail: async (_id, code) => { memory.status = 'failed'; memory.failure = code; },
    requireReauthorization: async () => { memory.connection = 'reauth_required'; },
    recordConnectionError: async () => {},
  };
  const requests: { url: string; body: Record<string, unknown> }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const body = url.includes('/token') ? Object.fromEntries(new URLSearchParams(String(init.body))) : JSON.parse(String(init.body ?? '{}'));
    requests.push({ url, body });
    if (url.includes('/token')) {
      assert.equal(body.refresh_token, 'stored-refresh-token');
      return Response.json({ access_token: 'fresh-access' });
    }
    if (overrides.googleError) return Response.json(overrides.googleError.body, { status: overrides.googleError.status });
    const dimensions = body.dimensions as string[];
    if (dimensions.length === 1) {
      return Response.json({ rows: [{ keys: ['2026-12-01'], clicks: 5, impressions: 100, position: 3 },
        { keys: ['2026-12-02'], clicks: 7, impressions: 150, position: 2.5 }], metadata: { first_incomplete_date: '2026-12-03' } });
    }
    const values: Record<string, string> = { query: 'web design', page: 'https://Example.com/services/?utm_source=x', country: 'usa',
      device: 'MOBILE' };
    return Response.json({ rows: [{ keys: dimensions.map((dimension) => (dimension === 'date' ? '2026-12-01' : values[dimension])),
      clicks: 2, impressions: 40, position: 4 }] });
  }) as unknown as typeof fetch;
  const deps: SyncDeps = {
    store, http: { fetch: fetchImpl, sleep: async () => {} }, config, importKey: () => importTokenKey(KEY), now: () => NOW,
    nonRetriable: (error) => Object.assign(new Error(error.message), { nonRetriable: true, code: error.code }),
  };
  // Inngest returns step results through JSON; replay the same here.
  const step = { run: async <T>(_id: string, fn: () => Promise<T>) => JSON.parse(JSON.stringify(await fn() ?? null)) as T };
  return { memory, deps, step, requests };
}

test('worker: fetches final days only, every dimension, and records the fetched days', async () => {
  const { memory, deps, step, requests } = await setup();
  const result = await runGscSync({ runId: 'run-1' }, step, deps);
  assert.equal(memory.status, 'succeeded');
  assert.equal(result.finalThrough, '2026-12-02');
  assert.deepEqual([...memory.totals.keys()].sort(), ['web|2026-12-01', 'web|2026-12-02']);
  const dimensions = new Set([...memory.rows.values()].map((row) => row.dimension));
  assert.deepEqual([...dimensions].sort(), ['country', 'device', 'page', 'query', 'query_page']);
  const page = [...memory.rows.values()].find((row) => row.dimension === 'page')!;
  assert.match(page.pageKeyHash ?? '', /^[0-9a-f]{64}$/, 'page URLs are normalized and hashed for matching');
  assert.equal(memory.days.get('web|date|2026-12-02')?.rows, 1);
  assert.equal(memory.days.has('web|date|2026-12-03'), false, 'incomplete days are not marked as fetched');
  const rowRequests = requests.filter((request) => Array.isArray(request.body.dimensions) && (request.body.dimensions as string[]).length > 1);
  assert.ok(rowRequests.every((request) => request.body.dataState === 'final' && request.body.endDate === '2026-12-02'));
  assert.ok(requests.every((request) => !JSON.stringify(request.body).includes('fresh-access')), 'the token travels only in headers');
});

test('worker: replaying the run rewrites the same rows (idempotent)', async () => {
  const { memory, deps, step } = await setup();
  await runGscSync({ runId: 'run-1' }, step, deps);
  const snapshot = { totals: memory.totals.size, rows: memory.rows.size, days: memory.days.size };
  memory.status = 'running';
  await runGscSync({ runId: 'run-1' }, step, deps);
  assert.deepEqual({ totals: memory.totals.size, rows: memory.rows.size, days: memory.days.size }, snapshot);
});

test('worker: up to date means no Google request beyond the plan', async () => {
  const { memory, deps, step, requests } = await setup({ lastFetched: '2026-12-05' });
  const result = await runGscSync({ runId: 'run-1' }, step, deps);
  assert.equal(result.upToDate, true);
  assert.equal(requests.length, 0);
  assert.equal(memory.status, 'succeeded');
});

test('worker: a revoked authorization ends the run and requires reconnection', async () => {
  const { memory, deps, step } = await setup();
  deps.http.fetch = (async () => Response.json({ error: 'invalid_grant' }, { status: 400 })) as unknown as typeof fetch;
  await assert.rejects(runGscSync({ runId: 'run-1' }, step, deps), (error: { nonRetriable?: boolean; code?: string }) =>
    error.nonRetriable === true && error.code === 'GOOGLE_AUTH_REVOKED');
  assert.equal(memory.status, 'failed');
  assert.equal(memory.failure, 'GOOGLE_AUTH_REVOKED');
  assert.equal(memory.connection, 'reauth_required');
});

test('worker: retriable provider errors are rethrown for Inngest to retry; finished runs are refused', async () => {
  const unavailable = await setup({ googleError: { status: 503, body: {} } });
  await assert.rejects(runGscSync({ runId: 'run-1' }, unavailable.step, unavailable.deps), (error: { nonRetriable?: boolean }) => !error.nonRetriable);
  assert.notEqual(unavailable.memory.status, 'failed');
  const finished = await setup();
  finished.memory.status = 'succeeded';
  await assert.rejects(runGscSync({ runId: 'run-1' }, finished.step, finished.deps), (error: { code?: string }) => error.code === 'SYNC_RUN_FINISHED');
  const unconfigured = await setup();
  unconfigured.deps.config = null;
  await assert.rejects(runGscSync({ runId: 'run-1' }, unconfigured.step, unconfigured.deps),
    (error: { code?: string }) => error.code === 'GSC_NOT_CONFIGURED');
  assert.ok(new SyncError('X', 'y', false) instanceof Error);
});
