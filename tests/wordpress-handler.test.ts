import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ConnectorStatus, WpTransport } from '../supabase/functions/_shared/wordpress/client.ts';
import { sha256Hex } from '../supabase/functions/_shared/wordpress/digest.ts';
import type { ExecutionRow } from '../supabase/functions/_shared/wordpress/execution.ts';
import { decryptWpSecret, encryptWpSecret } from '../supabase/functions/_shared/wordpress/secret.ts';
import type { ConnectionRecord, Role, TaskRecord } from '../supabase/functions/_shared/wordpress/records.ts';
import { importTokenKey, toPgBytea } from '../supabase/functions/_shared/seo/token-crypto.ts';
import { handleWordpress } from '../supabase/functions/wordpress/handler.ts';
import type { WordpressDeps } from '../supabase/functions/wordpress/types.ts';

const KEY_B64 = Buffer.alloc(32, 9).toString('base64');
const PROJECT = '11111111-1111-4111-8111-111111111111';
const CONNECTION = '22222222-2222-4222-8222-222222222222';
const TASK = '33333333-3333-4333-8333-333333333333';
const PASSWORD = 'abcd efgh ijkl mnop qrst uvwx';
const STATUS: ConnectorStatus = {
  connector_version: '1.0.0', wp_version: '6.8.1', home_url: 'https://example.com/', seo_plugin: 'yoast', seo_plugin_version: '25.3',
  user: { id: 7, roles: ['editor'], capabilities: { edit_posts: true, edit_pages: true, edit_others_posts: true, edit_others_pages: true,
    edit_published_posts: true, edit_published_pages: true, manage_options: false } },
};
const json = (status: number, body: unknown) => ({ status, body: new TextEncoder().encode(JSON.stringify(body)) });

type Calls = Record<string, unknown[][]>;
type Setup = { role?: Role | null; connection?: ConnectionRecord | null; task?: TaskRecord | null; answers?: Array<ReturnType<typeof json>>;
  verified?: boolean; failQueue?: boolean };

async function storedConnection(): Promise<ConnectionRecord> {
  const sealed = await encryptWpSecret(await importTokenKey(KEY_B64), PASSWORD, CONNECTION, PROJECT);
  return { id: CONNECTION, status: 'active', siteUrl: 'https://example.com/', username: 'asimply', ciphertext: toPgBytea(sealed.ciphertext),
    nonce: toPgBytea(sealed.nonce), keyVersion: 1, connectorVersion: '1.0.0', wpVersion: '6.8.1', seoPlugin: 'yoast', seoPluginVersion: '25.3',
    seoPluginSupported: true, checks: [], lastCheckedAt: null, connectedAt: null, lastErrorCode: null };
}

function execution(overrides: Partial<ExecutionRow> = {}): ExecutionRow {
  return { task_id: TASK, field: 'description', wp_object_type: 'page', wp_object_id: 42, revision: 1, before_value: 'Old', before_hash: 'a'.repeat(64),
    proposed_value: null, warnings: [], approved_revision: null, approved_by: null, approved_role: null, approved_at: null, operation: null,
    operation_key: null, operation_state: null, applied_hash: null, applied_at: null, verified_at: null, last_check_at: null, next_check_at: null,
    verify_attempts: 0, last_observed_value: null, failure_code: null, failure_message: null, rolled_back_at: null, proposal_connection_id: null, ...overrides };
}

function taskRecord(status: string, ex: ExecutionRow): TaskRecord {
  return { row: { id: TASK, status }, status, completionSource: status === 'applied' ? 'integration' : null, actionType: 'set_meta_description',
    pageKeyHex: null, execution: ex, targetUrl: 'https://example.com/about-us/' };
}

function harness(setup: Setup = {}) {
  const calls: Calls = {};
  const logs: Record<string, unknown>[] = [];
  const sent: { url: string; authorization: string; json?: string }[] = [];
  const events: unknown[] = [];
  const answers = [...(setup.answers ?? [])];
  const record = (name: string, value: unknown) => (...args: unknown[]) => {
    (calls[name] ??= []).push(args);
    return Promise.resolve({ ok: true, value });
  };
  const transport: WpTransport = async (url, request) => {
    sent.push({ url, ...request });
    const answer = answers.shift();
    if (!answer) throw new Error('unexpected request');
    return answer;
  };
  const deps: WordpressDeps = {
    authenticate: async (request) => (request.headers.get('authorization') === 'Bearer good' ? { ok: true, subject: 'user_1' } : { ok: false, misconfigured: false }),
    store: {
      loadProject: record('loadProject', { id: PROJECT, organizationId: 'org', normalizedUrl: 'https://example.com/',
        verificationStatus: setup.verified === false ? 'pending' : 'verified', archived: false }),
      loadRole: record('loadRole', setup.role === undefined ? 'owner' : setup.role),
      loadConnection: record('loadConnection', setup.connection ?? null),
      loadTask: record('loadTask', setup.task ?? null),
      saveConnection: record('saveConnection', {}),
      connectionChecked: record('connectionChecked', {}),
      requireReauth: record('requireReauth', null),
      duplicateCount: record('duplicateCount', 0),
      propose: record('propose', {}),
      approve: record('approve', {}),
      begin: record('begin', { operation_key: `rollback:${TASK}:r1:1` }),
      rollbackRefused: record('rollbackRefused', {}),
      finishWrite: record('finishWrite', {}),
      limits: record('limits', {}),
    } as unknown as WordpressDeps['store'],
    config: () => ({ encryptionKey: KEY_B64, eventsConfigured: true, localTest: false }),
    importKey: (raw) => importTokenKey(raw),
    transport: () => transport,
    fetchPage: () => async () => ({ status: 200, contentType: 'text/html', text: '' }),
    sendEvent: async (event) => { if (setup.failQueue) throw new Error('queue down'); events.push(event); },
    newId: () => CONNECTION,
    now: () => Date.parse('2026-12-13T09:00:00Z'),
    log: (event, details) => { logs.push({ event, ...details }); },
  };
  const call = async (body: unknown, token = 'good') => {
    const response = await handleWordpress(new Request('http://local/wordpress', { method: 'POST', headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify(body) }), deps);
    return { status: response.status, body: await response.json() as Record<string, unknown> & { error?: { code: string } } };
  };
  return { call, calls, logs, sent, events };
}

test('requests need a Clerk token, a valid body and project membership', async () => {
  const h = harness();
  assert.equal((await h.call({ action: 'status', projectId: PROJECT }, 'bad')).status, 401);
  assert.equal((await h.call({ action: 'status', projectId: 'not-a-uuid' })).status, 400);
  assert.equal((await h.call({ action: 'status', projectId: PROJECT, extra: true })).status, 400, 'unknown fields are refused');
  assert.equal((await h.call({ action: 'task_approve', projectId: PROJECT, taskId: TASK, revision: 0 })).status, 400);
  const outsider = harness({ role: null });
  const result = await outsider.call({ action: 'status', projectId: PROJECT });
  assert.equal(result.status, 404);
  assert.equal(result.body.error?.code, 'PROJECT_NOT_FOUND');
});

test('editors and viewers cannot connect, approve, apply or roll back; viewers cannot propose', async () => {
  for (const role of ['editor', 'viewer'] as const) {
    const h = harness({ role });
    for (const body of [{ action: 'connect', projectId: PROJECT, username: 'a', applicationPassword: 'b' }, { action: 'disconnect', projectId: PROJECT },
      { action: 'task_approve', projectId: PROJECT, taskId: TASK, revision: 1 }, { action: 'task_apply', projectId: PROJECT, taskId: TASK, revision: 1 },
      { action: 'task_rollback', projectId: PROJECT, taskId: TASK }]) {
      const result = await h.call(body);
      assert.equal(result.status, 403, `${role} ${body.action}`);
    }
    assert.equal(h.sent.length + (h.calls.approve?.length ?? 0) + (h.calls.begin?.length ?? 0), 0);
  }
  const viewer = harness({ role: 'viewer' });
  assert.equal((await viewer.call({ action: 'task_propose', projectId: PROJECT, taskId: TASK, proposed: 'x' })).status, 403);
});

test('connect: failed checks store nothing; passing checks store only an encrypted password', async () => {
  const unverified = harness({ verified: false });
  assert.equal((await unverified.call({ action: 'connect', projectId: PROJECT, username: 'asimply', applicationPassword: PASSWORD })).status, 409);
  assert.equal(unverified.sent.length, 0, 'an unverified site is never contacted');

  const admin = harness({ answers: [json(200, { ...STATUS, user: { ...STATUS.user, roles: ['administrator'],
    capabilities: { ...STATUS.user.capabilities, manage_options: true } } })] });
  const refused = await admin.call({ action: 'connect', projectId: PROJECT, username: 'admin', applicationPassword: PASSWORD });
  assert.equal(refused.body.connected, false);
  assert.equal(admin.calls.saveConnection, undefined, 'an administrator account is refused and nothing is stored');

  const wrongSite = harness({ answers: [json(200, { ...STATUS, home_url: 'https://elsewhere.example/' })] });
  assert.equal((await wrongSite.call({ action: 'connect', projectId: PROJECT, username: 'asimply', applicationPassword: PASSWORD })).body.connected, false);
  assert.equal(wrongSite.calls.saveConnection, undefined);

  const badPassword = harness({ answers: [json(401, { code: 'incorrect_password' })] });
  assert.equal((await badPassword.call({ action: 'connect', projectId: PROJECT, username: 'asimply', applicationPassword: 'wrong' })).body.connected, false);
  assert.equal(badPassword.calls.saveConnection, undefined);

  const good = harness({ answers: [json(200, STATUS)] });
  const connected = await good.call({ action: 'connect', projectId: PROJECT, username: 'asimply', applicationPassword: PASSWORD });
  assert.equal(connected.body.connected, true);
  assert.ok(good.sent[0].url.startsWith('https://example.com/wp-json/asimply/v1/'));
  const [, connectionId, , payload, secret] = good.calls.saveConnection[0] as [string, string, string, Record<string, unknown>, { ciphertext: string; nonce: string; keyVersion: number }];
  assert.equal(connectionId, CONNECTION);
  assert.ok(!JSON.stringify(payload).includes('abcd'), 'the password is not in the stored payload');
  assert.ok(!secret.ciphertext.includes('abcd'));
  assert.equal(await decryptWpSecret(await importTokenKey(KEY_B64), secret, CONNECTION, PROJECT), PASSWORD);
  assert.ok(!JSON.stringify(good.logs).includes('abcd') && !JSON.stringify(connected.body).includes('abcd'), 'never logged or returned');
});

test('propose reads the current value from WordPress and refuses HTML before anything is stored', async () => {
  const h = harness({ connection: await storedConnection(), task: taskRecord('suggested', execution()),
    answers: [json(200, { object: { type: 'page', id: 42 }, field: 'description', value: 'Old', hash: await sha256Hex('Old') })] });
  const result = await h.call({ action: 'task_propose', projectId: PROJECT, taskId: TASK, proposed: '<script>x</script> About us' });
  assert.equal(result.status, 422);
  assert.equal(result.body.error?.code, 'VALUE_REFUSED');
  assert.equal(h.calls.propose, undefined);
});

test('rollback is refused, and recorded, when the field changed after Asimply applied it', async () => {
  const applied = await sha256Hex('Applied by Asimply');
  const h = harness({ connection: await storedConnection(),
    task: taskRecord('applied', execution({ proposed_value: 'Applied by Asimply', applied_hash: applied, applied_at: '2026-12-13T08:00:00Z' })),
    answers: [json(200, { object: { type: 'page', id: 42 }, field: 'description', value: 'Edited in wp-admin', hash: await sha256Hex('Edited in wp-admin') })] });
  const result = await h.call({ action: 'task_rollback', projectId: PROJECT, taskId: TASK });
  assert.equal(result.status, 409);
  assert.equal(result.body.error?.code, 'WP_ROLLBACK_REFUSED');
  assert.equal(h.calls.rollbackRefused.length, 1);
  assert.equal(h.calls.begin, undefined, 'no rollback write is queued');
  assert.equal(h.events.length, 0);
  assert.equal(h.sent.length, 1, 'only the read was sent');
});

test('apply queues the write under the database operation key; a queue failure is recorded as failed, nothing sent', async () => {
  const ok = harness({ task: taskRecord('approved', execution()) });
  await ok.call({ action: 'task_apply', projectId: PROJECT, taskId: TASK, revision: 1 });
  assert.deepEqual(ok.calls.begin[0].slice(0, 4), [TASK, PROJECT, 'apply', 1]);
  assert.equal((ok.events[0] as { data: { operationKey: string } }).data.operationKey, `rollback:${TASK}:r1:1`);
  assert.equal(ok.sent.length, 0, 'the Edge Function never writes to WordPress itself');
  const down = harness({ task: taskRecord('approved', execution()), failQueue: true });
  const result = await down.call({ action: 'task_apply', projectId: PROJECT, taskId: TASK, revision: 1 });
  assert.equal(result.status, 503);
  assert.deepEqual(down.calls.finishWrite[0].slice(0, 2), [`rollback:${TASK}:r1:1`, 'failed']);
});
