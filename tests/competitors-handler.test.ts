import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleCompetitors } from '../supabase/functions/competitors/handler.ts';
import type { CompetitorsDeps, NewCompetitor, Role } from '../supabase/functions/competitors/types.ts';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const COMPETITOR = '22222222-2222-4222-8222-222222222222';
const RUN = '33333333-3333-4333-8333-333333333333';

type Options = { role?: Role | null; code?: string; enabled?: boolean; events?: boolean; created?: boolean; dispatchFails?: boolean; rebuildFails?: boolean; context?: string[]; token?: boolean };
function harness(options: Options = {}) {
  const calls: string[] = [];
  const added: NewCompetitor[] = [];
  const result = <T>(name: string, value: T) => { calls.push(name); return Promise.resolve(options.code ? { ok: false as const, code: options.code } : { ok: true as const, value }); };
  const deps: CompetitorsDeps = {
    authenticate: async () => (options.token === false ? { ok: false, misconfigured: false } : { ok: true, subject: 'user_1' }),
    enabled: () => options.enabled ?? true, eventsConfigured: () => options.events ?? true,
    loadProject: async (id) => ({ ok: true, value: id === PROJECT ? { id, organizationId: 'org', domain: 'harbour-pixel.example', verificationStatus: 'verified', archived: false } : null }),
    loadRole: async () => ({ ok: true, value: options.role === undefined ? 'editor' : options.role }),
    contextCompetitors: async () => options.context ?? [],
    add: (_project, competitor) => { added.push(competitor); return result('add', COMPETITOR); },
    update: () => result('update', null), remove: () => result('remove', null), schedule: () => result('schedule', null),
    createRun: (_project, refresh) => result(`create:${refresh}`, { id: RUN, created: options.created ?? true }),
    dispatch: async () => { calls.push('dispatch'); if (options.dispatchFails) throw new Error('down'); },
    failRun: async (_run, code) => { calls.push(`fail:${code}`); },
    decide: () => result('decide', null), review: (_project, ids) => result(`review:${ids?.length ?? 'all'}`, 2),
    refreshReport: async () => { calls.push('rebuild'); if (options.rebuildFails) throw new Error('x'); },
    log: () => undefined,
  };
  const call = async (body: Record<string, unknown>) => {
    const response = await handleCompetitors(new Request('http://localhost/competitors', { method: 'POST', body: JSON.stringify({ projectId: PROJECT, ...body }) }), deps);
    const json = await response.json() as { error?: { code: string } } & Record<string, unknown>;
    return { status: response.status, code: json.error?.code ?? null, json };
  };
  return { call, calls, added };
}

test('every action needs a token, a known project and membership; viewers may only read the status', async () => {
  assert.equal((await harness({ token: false }).call({ action: 'status' })).status, 401);
  assert.equal((await harness({ role: null }).call({ action: 'status' })).status, 404);
  assert.equal((await harness().call({ action: 'status', projectId: COMPETITOR })).status, 404);
  assert.deepEqual((await harness({ role: 'viewer' }).call({ action: 'status' })).json, { success: true, enabled: true, verified: true });
  for (const body of [{ action: 'add', url: 'rival.example.com' }, { action: 'remove', id: COMPETITOR }, { action: 'analyze' }, { action: 'schedule', frequency: 'weekly' }, { action: 'review', reviewed: true }]) {
    const h = harness({ role: 'viewer' });
    assert.equal((await h.call(body)).status, 403, body.action);
    assert.deepEqual(h.calls, []);
  }
});

test('adding normalizes the address, records where it came from, and refuses the own website and unsafe addresses', async () => {
  const h = harness({ context: ['https://www.simform.com/'] });
  assert.equal((await h.call({ action: 'add', url: 'https://www.Simform.com/services?utm=1' })).json.domain, 'simform.com');
  assert.equal(h.added[0].source, 'business_context');
  assert.equal((await h.call({ action: 'add', url: 'appinventiv.com', relevance: 'high' })).status, 200);
  assert.deepEqual([h.added[1].source, h.added[1].domain, h.added[1].relevance], ['manual', 'appinventiv.com', 'high']);
  for (const url of ['https://harbour-pixel.example/', 'https://blog.harbour-pixel.example/', 'http://127.0.0.1/', 'http://169.254.169.254/latest', 'http://localhost/', 'https://user:pw@rival.com/', 'ftp://rival.com/']) {
    const refused = await h.call({ action: 'add', url });
    assert.equal(refused.status, 400, url);
  }
  assert.equal(h.added.length, 2);
  assert.equal((await harness({ code: 'CP002' }).call({ action: 'add', url: 'rival.com' })).code, 'DUPLICATE');
  assert.equal((await harness({ code: 'CP001' }).call({ action: 'add', url: 'rival.com' })).code, 'COMPETITOR_LIMIT');
});

test('starting an analysis: switch, limits, an already running one, and a failed hand-over', async () => {
  assert.equal((await harness({ enabled: false }).call({ action: 'analyze' })).code, 'COMPETITOR_ANALYSIS_NOT_CONFIGURED');
  assert.equal((await harness({ events: false }).call({ action: 'analyze' })).code, 'INNGEST_NOT_CONFIGURED');
  const started = harness();
  assert.equal((await started.call({ action: 'analyze', refresh: true })).status, 202);
  assert.deepEqual(started.calls, ['create:true', 'dispatch']);
  const running = harness({ created: false });
  assert.equal((await running.call({ action: 'analyze' })).json.alreadyRunning, true);
  assert.deepEqual(running.calls, ['create:false'], 'a second click never starts a second job');
  for (const [code, status] of [['CP004', 409], ['CP005', 409], ['CP006', 429], ['CP007', 429]] as const) assert.equal((await harness({ code }).call({ action: 'analyze' })).status, status, code);
  const failed = harness({ dispatchFails: true });
  assert.equal((await failed.call({ action: 'analyze' })).code, 'DISPATCH_FAILED');
  assert.ok(failed.calls.includes('fail:DISPATCH_FAILED'), 'the run does not stay queued');
});

test('editing and removing rebuild the comparison without a crawl; a failed rebuild keeps the change', async () => {
  const h = harness({ rebuildFails: true });
  assert.equal((await h.call({ action: 'update', id: COMPETITOR, changes: { relevance: 'low' } })).status, 200);
  assert.equal((await h.call({ action: 'remove', id: COMPETITOR })).status, 200);
  assert.deepEqual(h.calls, ['update', 'rebuild', 'remove', 'rebuild']);
  assert.equal((await h.call({ action: 'update', id: COMPETITOR, changes: {} })).status, 400);
  assert.equal((await h.call({ action: 'update', id: COMPETITOR, changes: { domain: 'other.com' } })).status, 400, 'the address cannot be swapped');
  assert.equal((await harness({ code: 'P0002' }).call({ action: 'remove', id: COMPETITOR })).status, 404);
});

test('decisions and reviews are validated and mapped', async () => {
  const h = harness();
  assert.equal((await h.call({ action: 'opportunity', key: 'missing_service_coverage:mobile', status: 'dismissed', note: 'Later' })).status, 200);
  assert.equal((await h.call({ action: 'opportunity', key: 'missing_service_coverage:mobile', status: 'task_created' })).status, 400);
  assert.equal((await harness({ code: 'RC001' }).call({ action: 'opportunity', key: 'k', status: 'open' })).code, 'TASK_EXISTS');
  assert.equal((await h.call({ action: 'review', reviewed: true })).json.updated, 2);
  assert.equal((await h.call({ action: 'review', reviewed: true, ids: [COMPETITOR] })).status, 200);
  assert.deepEqual(h.calls, ['decide', 'review:all', 'review:1']);
  assert.equal((await harness({ code: 'XX000' }).call({ action: 'review', reviewed: true })).status, 503);
});
