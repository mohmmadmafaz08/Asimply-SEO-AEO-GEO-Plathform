import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type WpTransport, WpTransportError } from '../supabase/functions/_shared/wordpress/client.ts';
import { approvalDigest, sha256Hex } from '../supabase/functions/_shared/wordpress/digest.ts';
import type { ExecutionRow } from '../supabase/functions/_shared/wordpress/execution.ts';
import { encryptWpSecret } from '../supabase/functions/_shared/wordpress/secret.ts';
import { importTokenKey, toPgBytea } from '../supabase/functions/_shared/seo/token-crypto.ts';
import { attemptWrite, checkOnce, MAX_WRITE_ATTEMPTS, runWrite, type StepRunner, type WorkerDeps } from '../supabase/functions/_shared/wordpress/worker.ts';

const KEY_B64 = Buffer.alloc(32, 7).toString('base64');
const PROJECT = '11111111-1111-4111-8111-111111111111';
const CONNECTION = '22222222-2222-4222-8222-222222222222';
const TASK = '33333333-3333-4333-8333-333333333333';
const OP = `apply:${TASK}:r1:1`;
const json = (status: number, body: unknown) => ({ status, body: new TextEncoder().encode(JSON.stringify(body)) });

async function readyClaim(overrides: Record<string, unknown> = {}, attempt = 1) {
  const key = await importTokenKey(KEY_B64);
  const sealed = await encryptWpSecret(key, 'abcd efgh ijkl mnop qrst uvwx', CONNECTION, PROJECT);
  const before = await sha256Hex('Old title');
  const value = 'New title for the services page';
  const digest = await approvalDigest({ projectId: PROJECT, connectionId: CONNECTION, objectType: 'page', objectId: 42, field: 'title',
    beforeHash: before, proposedValue: value, revision: 1, approver: 'user_owner' });
  return { status: 'ready', operation_key: OP, kind: 'apply', task_id: TASK, project_id: PROJECT, connection_id: CONNECTION, site_url: 'https://example.com/',
    username: 'asimply', secret_ciphertext: toPgBytea(sealed.ciphertext).slice(2), secret_nonce: toPgBytea(sealed.nonce).slice(2), key_version: 1,
    object_type: 'page', object_id: 42, field: 'title', expected_hash: before, new_value: value, new_value_hash: await sha256Hex(value), attempt,
    approval: { digest, revision: 1, approver: 'user_owner', before_hash: before, proposed_value: value }, ...overrides };
}

function deps(claims: unknown[], answers: Array<ReturnType<typeof json> | Error>) {
  const finished: { outcome: string; details: Record<string, unknown> }[] = [];
  const reauth: string[] = [];
  const sent: Record<string, unknown>[] = [];
  const transport: WpTransport = async (_url, request) => {
    sent.push(JSON.parse(request.json ?? '{}'));
    const answer = answers.shift();
    if (!answer) throw new Error('no answer');
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const d: WorkerDeps = {
    store: {
      claimWrite: async () => ({ ok: true, value: claims.length > 1 ? claims.shift() : claims[0] }),
      finishWrite: async (_key: string, outcome: string, details: Record<string, unknown>) => { finished.push({ outcome, details }); return { ok: true, value: {} }; },
      requireReauth: async (projectId: string) => { reauth.push(projectId); return { ok: true, value: null }; },
    } as unknown as WorkerDeps['store'],
    importKey: () => importTokenKey(KEY_B64),
    transport,
    fetchPage: () => async () => ({ status: 200, contentType: 'text/html', text: '' }),
    now: () => 0,
  };
  return { d, finished, reauth, sent };
}

test('a write sends the approved value under the operation key and records it as applied', async () => {
  const { d, finished, sent } = deps([await readyClaim()], [json(200, { result: 'applied', hash: 'f'.repeat(64), previous_hash: 'e'.repeat(64), replayed: false })]);
  assert.deepEqual(await attemptWrite(d, OP), { kind: 'done', outcome: 'applied', operation: 'apply' });
  assert.equal(sent[0].operation_key, OP);
  assert.equal(sent[0].new_value, 'New title for the services page');
  assert.equal(finished[0].outcome, 'applied');
});

test('a field changed on the site is a conflict on the first attempt, never an overwrite', async () => {
  const { d, finished } = deps([await readyClaim()], [json(409, { code: 'asimply_changed', data: { current_hash: 'c'.repeat(64) } })]);
  assert.equal((await attemptWrite(d, OP) as { outcome: string }).outcome, 'conflict');
  assert.equal(finished[0].outcome, 'conflict');
  assert.equal(finished[0].details.code, 'WP_CONFLICT');
});

test('reconciliation: on a later attempt a field already holding the new value is this operation\'s own write', async () => {
  const claim = await readyClaim({}, 2);
  const { d, finished } = deps([claim], [json(409, { code: 'asimply_changed', data: { current_hash: claim.new_value_hash } })]);
  assert.equal((await attemptWrite(d, OP) as { outcome: string }).outcome, 'applied');
  assert.equal(finished[0].details.reconciled, true);
});

test('an answer lost after sending is uncertain (never failed); an unreachable site is retried without recording', async () => {
  const refusedConnection = new WpTransportError('WP_UNREACHABLE', 'connection refused', false);
  const lost = deps([await readyClaim()], [json(502, { code: 'bad_gateway' })]);
  assert.deepEqual(await attemptWrite(lost.d, OP), { kind: 'retry', uncertain: true, code: 'WP_HTTP' });
  assert.equal(lost.finished[0].outcome, 'uncertain');
  const down = deps([await readyClaim()], [refusedConnection]);
  assert.deepEqual(await attemptWrite(down.d, OP), { kind: 'retry', uncertain: false, code: 'WP_UNREACHABLE' });
  assert.equal(down.finished.length, 0);
  const dropped = deps([await readyClaim()], [new Error('socket closed after sending')]);
  assert.deepEqual(await attemptWrite(dropped.d, OP), { kind: 'retry', uncertain: true, code: 'WP_UNREACHABLE' }, 'an unclassified failure may have reached WordPress');
});

test('a refused Application Password requires reconnecting and fails the write', async () => {
  const { d, finished, reauth } = deps([await readyClaim()], [json(401, { code: 'rest_forbidden' })]);
  assert.equal((await attemptWrite(d, OP) as { outcome: string }).outcome, 'failed');
  assert.deepEqual(reauth, [PROJECT]);
  assert.equal(finished[0].details.code, 'WP_AUTH');
});

test('the worker refuses a claim whose value does not match the approval digest, and sends nothing', async () => {
  const tampered = await readyClaim({ new_value: 'Something else entirely', new_value_hash: await sha256Hex('Something else entirely') });
  const { d, finished, sent } = deps([tampered], []);
  assert.deepEqual(await attemptWrite(d, OP), { kind: 'done', outcome: 'refused', code: 'WP_APPROVAL_INVALID' });
  assert.equal(sent.length, 0);
  assert.equal(finished[0].details.code, 'WP_APPROVAL_INVALID');
  const forged = await readyClaim();
  forged.approval.digest = 'a'.repeat(64);
  const second = deps([forged], []);
  assert.equal((await attemptWrite(second.d, OP) as { code: string }).code, 'WP_APPROVAL_INVALID');
  assert.equal(second.sent.length, 0);
});

test('a claim the database refuses or already finished sends nothing', async () => {
  const refused = deps([{ status: 'refused', code: 'WP_NOT_CONNECTED' }], []);
  assert.equal((await attemptWrite(refused.d, OP) as { outcome: string }).outcome, 'refused');
  assert.equal(refused.finished[0].outcome, 'failed');
  const finished = deps([{ status: 'finished', state: 'applied' }], []);
  assert.deepEqual(await attemptWrite(finished.d, OP), { kind: 'done', outcome: 'finished' });
  assert.equal(finished.sent.length + finished.finished.length, 0);
});

test('runWrite retries with backoff, re-sending the same key, and gives up leaving an uncertain write uncertain', async () => {
  const answers = Array.from({ length: MAX_WRITE_ATTEMPTS }, () => json(503, { code: 'x' }));
  const { d, finished, sent } = deps([await readyClaim()], answers);
  const sleeps: string[] = [];
  const step: StepRunner = { run: (_id, fn) => fn(), sleep: async (_id, duration) => { sleeps.push(duration); } };
  const result = await runWrite(d, step, OP);
  assert.deepEqual(result, { kind: 'done', outcome: 'failed', code: 'WP_UNCERTAIN' });
  assert.equal(sent.length, MAX_WRITE_ATTEMPTS);
  assert.ok(sent.every((body) => body.operation_key === OP));
  assert.deepEqual(sleeps, ['10s', '1m', '5m', '15m']);
  assert.equal(finished.at(-1)?.details.code, 'WP_UNCERTAIN');
});

test('a scheduled check records matched, mismatch or unavailable with the next check time', async () => {
  const ex: ExecutionRow = { task_id: TASK, field: 'title', wp_object_type: 'page', wp_object_id: 42, revision: 1, before_value: 'Old', before_hash: 'a'.repeat(64),
    proposed_value: 'New title', warnings: [], approved_revision: 1, approved_by: 'u', approved_role: 'owner', approved_at: 'x', operation: null,
    operation_key: null, operation_state: null, applied_hash: 'b'.repeat(64), applied_at: '2026-12-13T08:00:00Z', verified_at: null, last_check_at: null,
    next_check_at: null, verify_attempts: 0, last_observed_value: null, failure_code: null, failure_message: null, rolled_back_at: null,
    proposal_connection_id: CONNECTION };
  const recorded: unknown[][] = [];
  const make = (html: string, targetUrl = 'https://example.com/services/'): WorkerDeps => ({
    store: {
      loadTask: async () => ({ ok: true, value: { row: {}, status: 'applied', completionSource: 'integration', actionType: 'set_seo_title', pageKeyHex: null,
        execution: ex, targetUrl } }),
      verifyResult: async (...args: unknown[]) => { recorded.push(args); return { ok: true, value: {} }; },
    } as unknown as WorkerDeps['store'],
    importKey: () => importTokenKey(KEY_B64), transport: async () => json(500, {}), now: () => 0,
    fetchPage: () => async () => ({ status: 200, contentType: 'text/html', text: `<html><head>${html}</head></html>` }),
  });
  const input = { taskId: TASK, projectId: PROJECT, appliedAt: ex.applied_at, actor: 'asimply', siteUrl: 'https://example.com/' };
  assert.equal(await checkOnce(make('<title>New title</title>'), input), 'verified');
  assert.equal(recorded[0][2], 'matched');
  assert.equal(recorded[0][4], null);
  assert.equal(await checkOnce(make('<title>Old</title>'), input), 'continue');
  assert.equal(recorded[1][2], 'mismatch');
  assert.equal(recorded[1][4], new Date(60_000).toISOString());
  assert.equal(await checkOnce(make('<title>New title</title>', 'https://other.example/services/'), input), 'continue');
  assert.equal(recorded[2][2], 'unavailable');
  assert.equal(await checkOnce(make('<title>New title</title>'), { ...input, appliedAt: '2026-01-01T00:00:00Z' }), 'stopped', 'a later apply supersedes this schedule');
});
