import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectionChecks, connectionUsable, sameSite, seoPluginState, siteUrlOf, versionSupported } from '../supabase/functions/_shared/wordpress/checks.ts';
import { type ConnectorStatus, createConnectorClient, type WpTransport, WpTransportError } from '../supabase/functions/_shared/wordpress/client.ts';
import { approvalDigest, sha256Hex } from '../supabase/functions/_shared/wordpress/digest.ts';
import { type ExecutionRow, executionState, executionView } from '../supabase/functions/_shared/wordpress/execution.ts';
import { valueProblem, valueWarnings } from '../supabase/functions/_shared/wordpress/values.ts';
import { comparable, nextCheckAt, observeField, verifyOutcome } from '../supabase/functions/_shared/wordpress/verify.ts';

const json = (status: number, body: unknown) => ({ status, body: new TextEncoder().encode(JSON.stringify(body)) });

export const STATUS: ConnectorStatus = {
  connector_version: '1.0.0', wp_version: '6.8.1', home_url: 'https://example.com/', seo_plugin: 'yoast', seo_plugin_version: '25.3',
  user: { id: 7, roles: ['editor'], capabilities: { edit_posts: true, edit_pages: true, edit_others_posts: true, edit_others_pages: true,
    edit_published_posts: true, edit_published_pages: true, manage_options: false } },
};

test('values: the hard refusals match the server rules; length and duplicates are warnings only', () => {
  assert.equal(valueProblem('title', '   ', null), 'EMPTY');
  assert.equal(valueProblem('title', 'x'.repeat(301), null), 'TOO_LONG');
  assert.equal(valueProblem('description', 'x'.repeat(1000), null), null);
  assert.equal(valueProblem('title', 'Line\nbreak', null), 'CONTROL_CHARACTERS');
  assert.equal(valueProblem('title', 'Bidi ‮ override', null), 'CONTROL_CHARACTERS');
  assert.equal(valueProblem('title', 'Hello <b>world</b>', null), 'HTML_NOT_ALLOWED');
  assert.equal(valueProblem('title', 'Use 3 < 5 and 7 > 2', null), null);
  assert.equal(valueProblem('title', '%%title%% | Studio', null), 'TEMPLATE_VARIABLE');
  assert.equal(valueProblem('title', '%sitename% Studio', null), 'TEMPLATE_VARIABLE');
  assert.equal(valueProblem('title', 'Save 20% today', null), null);
  assert.equal(valueProblem('title', 'Same', 'Same'), 'UNCHANGED');
  assert.equal(valueProblem('title', 'Café web design in Pune', null), null);
  assert.deepEqual(valueWarnings('title', 'Short', 0).map((w) => w.code), ['SHORTER_THAN_GUIDE']);
  assert.deepEqual(valueWarnings('description', 'x'.repeat(170), 2).map((w) => w.code), ['LONGER_THAN_GUIDE', 'DUPLICATE_IN_AUDIT']);
  assert.deepEqual(valueWarnings('title', 'Website design for small businesses | Studio', 0), []);
});

test('approval digest: deterministic and bound to every part (the database computes the same bytes)', async () => {
  const parts = { projectId: '11111111-1111-4111-8111-111111111111', connectionId: '22222222-2222-4222-8222-222222222222', objectType: 'page' as const,
    objectId: 42, field: 'description' as const, beforeHash: await sha256Hex(''), proposedValue: 'New description', revision: 3, approver: 'user_abc' };
  const digest = await approvalDigest(parts);
  assert.match(digest, /^[0-9a-f]{64}$/);
  assert.equal(digest, await approvalDigest({ ...parts }));
  for (const change of [{ revision: 4 }, { proposedValue: 'New description!' }, { objectId: 43 }, { approver: 'user_other' }, { field: 'title' as const },
    { connectionId: '33333333-3333-4333-8333-333333333333' }]) {
    assert.notEqual(await approvalDigest({ ...parts, ...change }), digest);
  }
  // Fixed vector, also asserted by supabase/tests/wordpress_action_engine_test.sql.
  assert.equal(digest, '1f923142160120269c9a4b08063eaabcbd87e63e06cbe627ac697f7aabb93ae5');
});

test('checks: HTTPS, identity, auth, connector, version, least privilege and SEO plugin', () => {
  const run = (status: Parameters<typeof connectionChecks>[0]['status'], siteUrl = 'https://example.com/') =>
    connectionChecks({ siteUrl, projectUrl: 'https://example.com/', httpAllowed: false, status });
  const ok = run({ ok: true, value: STATUS });
  assert.equal(ok.length, 8);
  assert.ok(ok.every((check) => check.ok));
  assert.equal(connectionUsable(ok), true);
  const http = run(null, 'http://example.com/');
  assert.equal(http[0].ok, false);
  assert.equal(connectionUsable(http), false);
  const admin = run({ ok: true, value: { ...STATUS, user: { ...STATUS.user, capabilities: { ...STATUS.user.capabilities, manage_options: true } } } });
  assert.match(admin.find((check) => check.id === 'capability')!.message, /administrator/);
  assert.equal(connectionUsable(admin), false);
  const author = run({ ok: true, value: { ...STATUS, user: { ...STATUS.user, capabilities: { ...STATUS.user.capabilities, edit_others_pages: false } } } });
  assert.equal(connectionUsable(author), false);
  const otherSite = run({ ok: true, value: { ...STATUS, home_url: 'https://attacker.example/' } });
  assert.equal(otherSite.find((check) => check.id === 'domain')!.ok, false);
  const none = run({ ok: true, value: { ...STATUS, seo_plugin: 'none', seo_plugin_version: null } });
  assert.equal(none.find((check) => check.id === 'seo_plugin')!.ok, false);
  assert.equal(connectionUsable(none), true, 'without an SEO plugin the connection works and tasks stay manual');
  const both = run({ ok: true, value: { ...STATUS, seo_plugin: 'both', seo_plugin_version: null } });
  assert.match(both.find((check) => check.id === 'seo_plugin')!.message, /both active/);
  const silent = run({ ok: true, value: { ...STATUS, seo_plugin: 'rank_math', seo_plugin_version: '1.0.284', seo_plugin_output: false } });
  assert.match(silent.find((check) => check.id === 'seo_plugin')!.message, /setup wizard/);
  assert.equal(seoPluginState({ ...STATUS, seo_plugin: 'rank_math', seo_plugin_version: '1.0.284', seo_plugin_output: false }).supported, false,
    'a plugin that prints no tags cannot carry automated changes');
  assert.equal(connectionUsable(silent), true);
  const oldConnector = run({ ok: true, value: { ...STATUS, connector_version: '2.0.0' } });
  assert.equal(connectionUsable(oldConnector), false);
  const auth = run({ ok: false, error: { code: 'WP_AUTH', message: 'x', httpStatus: 401, requestSent: false } });
  assert.equal(auth.find((check) => check.id === 'auth')!.ok, false);
  assert.equal(auth.find((check) => check.id === 'connector')!.message, 'Not checked: an earlier check failed.');
  const missing = run({ ok: false, error: { code: 'WP_CONNECTOR_MISSING', message: 'x', httpStatus: 404, requestSent: false } });
  assert.equal(missing.find((check) => check.id === 'connector')!.ok, false);
  assert.equal(versionSupported('25.3', { min: [20, 0, 0], belowMajor: 100 }), true);
  assert.equal(versionSupported('19.9', { min: [20, 0, 0], belowMajor: 100 }), false);
  assert.equal(versionSupported('1.0.99', { min: [1, 0, 100], belowMajor: 2 }), false);
  assert.equal(versionSupported('1.0.250.1', { min: [1, 0, 100], belowMajor: 2 }), true);
  assert.equal(sameSite('https://www.example.com/a', 'https://example.com/'), true);
  assert.equal(sameSite('https://example.com.evil.test/', 'https://example.com/'), false);
  assert.equal(siteUrlOf('https://Example.com/some/page'), 'https://example.com/');
});

const row = (overrides: Partial<ExecutionRow> = {}): ExecutionRow => ({ task_id: '11111111-1111-4111-8111-111111111111', field: 'title',
  wp_object_type: 'page', wp_object_id: '42', revision: 1, before_value: 'Old', before_hash: 'a'.repeat(64), proposed_value: 'New', warnings: [],
  approved_revision: null, approved_by: null, approved_role: null, approved_at: null, operation: null, operation_key: null, operation_state: null,
  applied_hash: null, applied_at: null, verified_at: null, last_check_at: null, next_check_at: null, verify_attempts: 0, last_observed_value: null,
  failure_code: null, failure_message: null, rolled_back_at: null, proposal_connection_id: null, ...overrides });

test('execution state: computed from the task status and the operation; manual completion has no execution view', () => {
  const state = (status: string, overrides: Partial<ExecutionRow> = {}, completion: string | null = null) =>
    executionState({ status, completion_source: completion }, row(overrides));
  assert.equal(state('suggested'), 'needs_value');
  assert.equal(state('awaiting_approval'), 'awaiting_approval');
  assert.equal(state('in_progress', { operation: 'apply', operation_state: 'sent' }), 'applying');
  assert.equal(state('in_progress', { operation: 'rollback', operation_state: 'queued' }), 'rolling_back');
  assert.equal(state('in_progress', { operation: 'apply', operation_state: 'uncertain' }), 'uncertain');
  assert.equal(state('failed', { failure_code: 'WP_CONFLICT' }), 'conflict');
  assert.equal(state('failed', { failure_code: 'WP_AUTH' }), 'failed');
  assert.equal(state('applied', {}, 'integration'), 'applied_not_verified');
  assert.equal(executionView({ status: 'applied', completion_source: 'manual' }, row(), 'u'), null);
  const view = executionView({ status: 'verified', completion_source: 'integration' }, row({ applied_hash: 'b'.repeat(64), approved_by: 'u1',
    approved_role: 'owner', approved_revision: 1, approved_at: 'x' }), 'u2');
  assert.equal(view?.can_rollback, true);
  assert.equal(view?.approved_by, 'an owner');
  assert.deepEqual(view?.wp_object, { type: 'page', id: 42 });
  assert.equal(executionView({ status: 'approved', completion_source: null }, row({ approved_by: 'me', approved_role: 'admin' }), 'me')?.approved_by, 'you');
  assert.equal(executionView({ status: 'verified', completion_source: 'integration' }, row({ applied_hash: 'b'.repeat(64), operation: 'rollback' }), null)?.can_rollback, false);
});

test('connector client: authenticated URLs under the connector path, validated answers and classified errors', async () => {
  const calls: { url: string; authorization: string; json?: string }[] = [];
  const answers = [json(200, STATUS), json(401, { code: 'rest_forbidden' }), json(404, { code: 'rest_no_route' }), json(404, { code: 'asimply_not_found' }),
    json(409, { code: 'asimply_changed', data: { status: 409, current_hash: 'c'.repeat(64) } }), json(500, { code: 'x' }), json(200, { unexpected: true })];
  const transport: WpTransport = async (url, request) => {
    calls.push({ url, ...request });
    return answers.shift()!;
  };
  const client = createConnectorClient(transport, { siteUrl: 'https://example.com/', username: 'asimply', password: 'abcd efgh ijkl mnop qrst uvwx' });
  assert.equal((await client.status()).ok, true);
  assert.equal(calls[0].url, 'https://example.com/wp-json/asimply/v1/status');
  assert.equal(calls[0].authorization, `Basic ${btoa('asimply:abcdefghijklmnopqrstuvwx')}`);
  const auth = await client.status();
  assert.equal(!auth.ok && auth.error.code, 'WP_AUTH');
  const missing = await client.status();
  assert.equal(!missing.ok && missing.error.code, 'WP_CONNECTOR_MISSING');
  const notFound = await client.readSeo({ type: 'page', id: 4 }, 'title');
  assert.equal(!notFound.ok && notFound.error.code, 'WP_NOT_FOUND');
  assert.equal(calls[3].url, 'https://example.com/wp-json/asimply/v1/seo?post=4&field=title');
  const write = { object: { type: 'page' as const, id: 4 }, field: 'title' as const, expectedHash: 'a'.repeat(64), newValue: 'New', operationKey: 'apply:x:r1:1' };
  const changed = await client.writeSeo(write);
  assert.ok(!changed.ok && changed.error.code === 'WP_CHANGED' && changed.error.currentHash === 'c'.repeat(64) && !changed.error.requestSent);
  assert.deepEqual(JSON.parse(calls[4].json!), { post: 4, post_type: 'page', field: 'title', expected_hash: 'a'.repeat(64), new_value: 'New',
    operation_key: 'apply:x:r1:1' });
  const serverError = await client.writeSeo(write);
  assert.ok(!serverError.ok && serverError.error.requestSent, 'a 5xx after a write is uncertain');
  const garbage = await client.writeSeo(write);
  assert.ok(!garbage.ok && garbage.error.code === 'WP_INVALID_RESPONSE' && garbage.error.requestSent);
  const failing = createConnectorClient(async () => { throw new WpTransportError('WP_TIMEOUT', 'slow', true); },
    { siteUrl: 'https://example.com/', username: 'u', password: 'p' });
  const timeout = await failing.writeSeo(write);
  assert.ok(!timeout.ok && timeout.error.code === 'WP_TIMEOUT' && timeout.error.requestSent);
  const readTimeout = await failing.status();
  assert.ok(!readTimeout.ok && !readTimeout.error.requestSent, 'a read is never a write');
});

test('verification: compares the public page, with entities decoded and whitespace normalized', async () => {
  const page = (head: string, contentType = 'text/html; charset=utf-8') => async () => ({ status: 200, contentType,
    text: `<!doctype html><html><head>${head}</head><body><p>Hi</p></body></html>` });
  const title = await observeField(page('<title>Web design &amp; apps  in Pune</title>'), 'https://example.com/a', 'title');
  assert.deepEqual(title, { status: 'observed', value: 'Web design & apps in Pune', httpStatus: 200 });
  assert.equal(verifyOutcome('Web design & apps in Pune', title), 'matched');
  const description = await observeField(page('<meta name="description" content="Old text">'), 'https://example.com/a', 'description');
  assert.equal(verifyOutcome('New text', description), 'mismatch');
  assert.equal(verifyOutcome('x', await observeField(page('', 'application/json'), 'https://example.com/a', 'title')), 'unavailable');
  const failed = await observeField(async () => { throw Object.assign(new Error('x'), { code: 'HTTP_ERROR_STATUS', httpStatus: 503 }); }, 'https://example.com/a', 'title');
  assert.deepEqual(failed, { status: 'unavailable', code: 'HTTP_ERROR_STATUS', httpStatus: 503 });
  assert.equal(comparable(' Á  b '), 'Á b');
  assert.equal(nextCheckAt(1, 0), new Date(60_000).toISOString());
  assert.equal(nextCheckAt(5, 0), null);
});
