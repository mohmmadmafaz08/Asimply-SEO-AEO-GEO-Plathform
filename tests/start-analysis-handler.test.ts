import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleStartAnalysis, type StartAnalysisDeps } from '../supabase/functions/start-analysis/handler.ts';
import { stageItems } from '../src/features/analysis/stages.ts';
import { type AnalysisRun, summarizeRuns } from '../src/lib/api/analysisApi.ts';

const PROJECT = '22222222-2222-4222-8222-222222222222';
const RUN = '33333333-3333-4333-8333-333333333333';

function setup(overrides: Partial<StartAnalysisDeps> = {}, body: Record<string, unknown> = { projectId: PROJECT }) {
  const calls = { created: 0, dispatched: 0, scopes: [] as string[] };
  const deps: StartAnalysisDeps = {
    authenticate: async () => ({ ok: true, subject: 'user_owner' }),
    parseProjectId: (body) => (body as { projectId?: string } | null)?.projectId === PROJECT ? PROJECT : null,
    configured: () => ({ events: true, fetching: true }),
    siteScopeEnabled: () => false,
    loadProject: async () => ({
      ok: true,
      project: {
        organizationId: 'org', domain: 'example.com', normalizedUrl: 'https://example.com',
        verificationStatus: 'verified', verifiedAt: '2026-11-29T00:00:00Z', archived: false,
      },
    }),
    loadMembership: async () => ({ ok: true, membership: { role: 'owner' } }),
    createRun: async (_project, _subject, scope) => {
      calls.created += 1;
      calls.scopes.push(scope);
      return { ok: true, runId: RUN, created: true };
    },
    dispatch: async () => {
      calls.dispatched += 1;
    },
    loadRun: async () => ({ id: RUN, status: 'queued', stage: 'queued', createdAt: '2026-11-29T10:00:00Z' }),
    ...overrides,
  };
  const send = async () => {
    const response = await handleStartAnalysis(new Request('https://fn.local/start-analysis', {
      method: 'POST', body: JSON.stringify(body),
    }), deps);
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  };
  return { calls, send };
}

const code = (body: Record<string, unknown>) => (body.error as { code: string }).code;

test('creates a queued run, dispatches it and returns 202', async () => {
  const { calls, send } = setup();
  const { status, body } = await send();
  assert.equal(status, 202);
  assert.deepEqual(body.run, { id: RUN, status: 'queued', stage: 'queued', createdAt: '2026-11-29T10:00:00Z' });
  assert.deepEqual(calls, { created: 1, dispatched: 1, scopes: ['homepage'] });
});

test('a homepage analysis is the default scope', async () => {
  const { calls, send } = setup();
  assert.equal((await send()).status, 202);
  assert.deepEqual(calls.scopes, ['homepage']);
});

test('full-site analysis is refused unless the server explicitly enables it (default disabled)', async () => {
  const disabled = setup({}, { projectId: PROJECT, scope: 'site' });
  const { status, body } = await disabled.send();
  assert.equal(status, 403);
  assert.equal(code(body), 'SITE_ANALYSIS_DISABLED');
  assert.equal(disabled.calls.created, 0);
  const enabled = setup({ siteScopeEnabled: () => true }, { projectId: PROJECT, scope: 'site' });
  assert.equal((await enabled.send()).status, 202);
  assert.deepEqual(enabled.calls.scopes, ['site']);
});

test('an unknown scope is rejected; enabling site analysis does not bypass role or verification checks', async () => {
  const unknown = setup({ siteScopeEnabled: () => true }, { projectId: PROJECT, scope: 'everything' });
  assert.equal(code((await unknown.send()).body), 'INVALID_REQUEST');
  assert.equal(unknown.calls.created, 0);
  const viewer = setup({ siteScopeEnabled: () => true, loadMembership: async () => ({ ok: true, membership: { role: 'viewer' } }) },
    { projectId: PROJECT, scope: 'site' });
  assert.equal((await viewer.send()).status, 403);
  assert.equal(viewer.calls.created, 0);
  const limited = setup({ siteScopeEnabled: () => true, createRun: async () => ({ ok: false, code: 'AL003', message: 'Daily site analysis limit reached (5 runs per day)' }) },
    { projectId: PROJECT, scope: 'site' });
  const limitedResponse = await limited.send();
  assert.equal(limitedResponse.status, 429);
  assert.equal(code(limitedResponse.body), 'USAGE_LIMIT_REACHED');
});

test('recovers the active run instead of creating a second one', async () => {
  const { send } = setup({ createRun: async () => ({ ok: true, runId: RUN, created: false }) });
  const { status, body } = await send();
  assert.equal(status, 200);
  assert.equal(body.created, false);
});

test('a failed dispatch still returns the persisted run for later reconciliation', async () => {
  const { send } = setup({ dispatch: async () => { throw new Error('Inngest down'); } });
  assert.equal((await send()).status, 202);
});

test('rejects unauthenticated requests', async () => {
  const { calls, send } = setup({ authenticate: async () => ({ ok: false, misconfigured: false }) });
  const { status, body } = await send();
  assert.equal(status, 401);
  assert.equal(code(body), 'UNAUTHENTICATED');
  assert.equal(calls.created, 0);
});

test('hides other tenants projects and forbids viewers', async () => {
  const outsider = setup({ loadMembership: async () => ({ ok: true, membership: null }) });
  assert.equal(code((await outsider.send()).body), 'PROJECT_NOT_FOUND');
  assert.equal(outsider.calls.created, 0);
  const viewer = setup({ loadMembership: async () => ({ ok: true, membership: { role: 'viewer' } }) });
  assert.equal((await viewer.send()).status, 403);
});

test('requires verified ownership before creating a run', async () => {
  const { calls, send } = setup({
    loadProject: async () => ({
      ok: true,
      project: {
        organizationId: 'org', domain: 'example.com', normalizedUrl: 'https://example.com',
        verificationStatus: 'pending', verifiedAt: null, archived: false,
      },
    }),
  });
  assert.equal(code((await send()).body), 'WEBSITE_NOT_VERIFIED');
  assert.equal(calls.created, 0);
});

test('refuses to queue runs when background processing is not configured', async () => {
  const { calls, send } = setup({ configured: () => ({ events: false, fetching: true }) });
  const { status, body } = await send();
  assert.equal(status, 503);
  assert.equal(code(body), 'ANALYSIS_NOT_CONFIGURED');
  assert.equal(calls.created, 0);
});

test('maps server-side limits and database checks to stable errors', async () => {
  const limited = setup({
    createRun: async () => ({ ok: false, code: 'AL001', message: 'Daily analysis limit reached (20 runs per day)' }),
  });
  const limitedResponse = await limited.send();
  assert.equal(limitedResponse.status, 429);
  assert.equal(code(limitedResponse.body), 'USAGE_LIMIT_REACHED');
  const noContext = setup({ createRun: async () => ({ ok: false, code: 'AV002', message: 'x' }) });
  assert.equal(code((await noContext.send()).body), 'BUSINESS_CONTEXT_REQUIRED');
  const unknown = setup({ createRun: async () => ({ ok: false, code: 'XX000', message: 'internal detail' }) });
  const unknownResponse = await unknown.send();
  assert.equal(code(unknownResponse.body), 'ANALYSIS_START_FAILED');
  assert.doesNotMatch(JSON.stringify(unknownResponse.body), /internal detail/);
});

function run(overrides: Partial<AnalysisRun>): AnalysisRun {
  return {
    id: 'r', scope: 'homepage', pageLimit: 1, status: 'succeeded', stage: 'completed', pagesDone: 1, findingsCount: 2, errorCode: null,
    errorMessage: null, createdAt: '2026-11-29T10:00:00Z', startedAt: null, finishedAt: null, ...overrides,
  };
}

test('keeps the latest successful analysis separate from an active run', () => {
  const summary = summarizeRuns([
    run({ id: 'active', status: 'running', stage: 'analysing' }),
    run({ id: 'old-fail', status: 'failed', stage: 'failed' }),
    run({ id: 'good' }),
  ]);
  assert.equal(summary.active?.id, 'active');
  assert.equal(summary.latestSucceeded?.id, 'good');
  assert.equal(summary.latestFailed, null);
});

test('shows a failure only when it is the newest finished run', () => {
  assert.equal(summarizeRuns([run({ id: 'f', status: 'failed', stage: 'failed' }), run({ id: 'g' })]).latestFailed?.id, 'f');
  assert.equal(summarizeRuns([run({ id: 'g' }), run({ id: 'f', status: 'failed', stage: 'failed' })]).latestFailed, null);
});

test('stage items reflect only the persisted stage of an active run', () => {
  const states = (stage: AnalysisRun['stage']) =>
    stageItems({ status: stage === 'queued' ? 'queued' : 'running', stage }).map((item) => item.state);
  assert.deepEqual(states('queued'), ['current', 'pending', 'pending', 'pending', 'pending']);
  assert.deepEqual(states('fetching'), ['done', 'current', 'pending', 'pending', 'pending']);
  assert.deepEqual(states('analysing'), ['done', 'done', 'current', 'pending', 'pending']);
  assert.deepEqual(states('saving'), ['done', 'done', 'done', 'current', 'pending']);
  assert.deepEqual(stageItems({ status: 'running', stage: 'analysing' }).map((item) => item.label), [
    'Analysis queued', 'Fetching website', 'Analysing website', 'Saving results', 'Analysis completed',
  ]);
});

test('a succeeded run shows every stage done, derived from its status alone', () => {
  assert.deepEqual(stageItems({ status: 'succeeded', stage: 'completed' }).map((item) => item.state),
    ['done', 'done', 'done', 'done', 'done']);
});
