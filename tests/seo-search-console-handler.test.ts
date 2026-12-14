import assert from 'node:assert/strict';
import { test } from 'node:test';
import { googleConfig, GSC_SCOPE } from '../supabase/functions/_shared/seo/google/config.ts';
import { GoogleApiError, type GoogleErrorCode } from '../supabase/functions/_shared/seo/google/http.ts';
import { sha256Bytes } from '../supabase/functions/_shared/seo/google/oauth.ts';
import { decryptToken, encryptToken, fromPgBytea, importTokenKey, tokenContext, toPgBytea } from '../supabase/functions/_shared/seo/token-crypto.ts';
import { handleSearchConsole } from '../supabase/functions/search-console/handler.ts';
import type { ConnectionRecord, ConsumedState, DbResult, Role, SearchConsoleDeps, StateRecord } from '../supabase/functions/search-console/types.ts';

const KEY = Buffer.alloc(32, 5).toString('base64');
const PROJECT = '11111111-1111-4111-8111-111111111111';
const ORG = '22222222-2222-4222-8222-222222222222';
const CONN = '33333333-3333-4333-8333-333333333333';
const RUN = '44444444-4444-4444-8444-444444444444';
const config = googleConfig((name) => ({ GOOGLE_OAUTH_CLIENT_ID: 'client-id', GOOGLE_OAUTH_CLIENT_SECRET: 'client-secret',
  GOOGLE_OAUTH_REDIRECT_URI: 'http://localhost:3000/app/integrations/google/callback', INTEGRATION_ENCRYPTION_KEY: KEY } as Record<string, string>)[name])!;
type ResponseBody = { success?: boolean; error?: { code: string }; status?: string; authorizationUrl?: string;
  properties?: { siteUrl: string; selectable: boolean }[]; expected?: string | null; revokedAtGoogle?: boolean; dataDeleted?: boolean; projectId?: string };
const SITES = [{ siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' }, { siteUrl: 'https://other.com/', permissionLevel: 'siteOwner' }];

async function sealedConnection(status: ConnectionRecord['status'] = 'active', propertyUrl: string | null = 'sc-domain:example.com') {
  const sealed = await encryptToken(await importTokenKey(KEY), 'stored-refresh', tokenContext(CONN, PROJECT));
  return { id: CONN, status, propertyUrl, scope: GSC_SCOPE as string | null, ciphertext: toPgBytea(sealed.ciphertext), nonce: toPgBytea(sealed.nonce), keyVersion: 1 };
}

function harness(options: { role?: Role | null; connection?: ConnectionRecord | null; consumed?: ConsumedState; configured?: boolean;
  tokens?: { access_token: string; refresh_token?: string; scope?: string }; syncCode?: string; dispatchFails?: boolean;
  pages?: Record<string, string>; reserve?: DbResult<{ reserved: boolean; inspectedAt: string | null }>; inspectFails?: GoogleErrorCode;
  monitorCode?: string } = {}) {
  const calls: Record<string, unknown[]> = {};
  const record = (name: string, value: unknown) => { (calls[name] ??= []).push(value); };
  let connection = options.connection === undefined ? null : options.connection;
  const reservation: { held: string | null; count: number } = { held: null, count: 0 };
  const impact: { held: string | null; count: number } = { held: null, count: 0 };
  const deps: SearchConsoleDeps = {
    authenticate: async (request) => (request.headers.get('authorization') === 'Bearer good'
      ? { ok: true, subject: 'user_1' } : { ok: false, misconfigured: false }),
    config: () => (options.configured === false ? null : config),
    eventsConfigured: () => true,
    importKey: () => importTokenKey(KEY),
    now: () => Date.parse('2026-12-06T12:00:00Z'),
    loadProject: async (id) => ({ ok: true, value: id === PROJECT ? { id, organizationId: ORG, normalizedUrl: 'https://www.example.com/',
      verificationStatus: 'verified', archived: false } : null }),
    loadRole: async () => ({ ok: true, value: options.role === undefined ? 'editor' : options.role }),
    loadConnection: async () => ({ ok: true, value: connection }),
    saveState: async (state: StateRecord) => { record('saveState', state); return { ok: true, value: null }; },
    consumeState: async (stateHash, subject) => { record('consumeState', { stateHash, subject });
      return { ok: true, value: options.consumed ?? { status: 'unknown' } }; },
    saveAuthorization: async (input) => {
      record('saveAuthorization', input);
      connection = { id: input.connectionId, status: 'authorized', propertyUrl: connection?.propertyUrl ?? null, scope: input.scope,
        ciphertext: toPgBytea(input.ciphertext), nonce: toPgBytea(input.nonce), keyVersion: input.keyVersion };
      return { ok: true, value: null };
    },
    selectProperty: async (projectId, property) => { record('selectProperty', property);
      return { ok: true, value: { changed: connection?.propertyUrl !== property.url } }; },
    requireReauthorization: async (projectId, code) => { record('requireReauthorization', code); },
    createSyncRun: async (projectId, subject, trigger) => { record('createSyncRun', trigger);
      return options.syncCode ? { ok: false, code: options.syncCode } : { ok: true, value: { runId: RUN, created: true } }; },
    dispatchSync: async (runId) => { record('dispatchSync', runId); if (options.dispatchFails) throw new Error('inngest down'); },
    failSyncRun: async (runId, code) => { record('failSyncRun', code); },
    disconnect: async (projectId, deleteData) => { record('disconnect', deleteData); return { ok: true, value: { status: 'disconnected', rowsDeleted: 0 } }; },
    lastInsightsAt: async () => null,
    refreshInsights: async () => { record('refreshInsights', true); return { recommendations: 1 }; },
    exchangeCode: async (_config, code, verifier) => { record('exchangeCode', { code, verifier });
      return options.tokens ?? { access_token: 'access-1', refresh_token: 'refresh-1', scope: GSC_SCOPE }; },
    refreshAccessToken: async (_config, token) => { record('refreshAccessToken', token); return 'access-2'; },
    revokeToken: async (_config, token) => { record('revokeToken', token); return true; },
    listSites: async () => SITES,
    resolvePageUrl: async (_projectId, pageKey) => ({ ok: true, value: options.pages?.[pageKey] ?? null }),
    reserveInspection: async (_projectId, pageKey, force) => {
      record('reserveInspection', { pageKey, force });
      return options.reserve ?? { ok: true, value: { reserved: true, inspectedAt: null } };
    },
    storeInspection: async (_projectId, pageKey, subject, result) => { record('storeInspection', { pageKey, subject, result });
      return { ok: true, value: null }; },
    inspectionFailed: async (_projectId, pageKey, code) => { record('inspectionFailed', code); },
    saveSettings: async (_projectId, thresholds) => { record('saveSettings', thresholds); return { ok: true, value: null }; },
    saveMonitoring: async (_projectId, input, subject) => { record('saveMonitoring', { input, subject });
      return options.monitorCode ? { ok: false, code: options.monitorCode } : { ok: true, value: null }; },
    setEventStatus: async (_projectId, eventId, status, subject, note) => { record('setEventStatus', { eventId, status, subject, note });
      return options.monitorCode ? { ok: false, code: options.monitorCode } : { ok: true, value: { changed: true } }; },
    // One reservation at a time, claimed synchronously (as the single SQL statement is atomic).
    reserveEvaluation: async (_projectId, intervalSeconds) => {
      record('reserveEvaluation', intervalSeconds);
      if (reservation.held) return { ok: true, value: { reserved: false, token: null } };
      reservation.held = `token-${++reservation.count}`;
      return { ok: true, value: { reserved: true, token: reservation.held } };
    },
    releaseEvaluation: async (_projectId, token) => {
      record('releaseEvaluation', token);
      if (reservation.held === token) reservation.held = null;
    },
    evaluateMonitoring: async () => { record('evaluateMonitoring', true);
      return { outcome: 'evaluated' as const, dataThrough: '2026-12-03', opened: 1, updated: 0, cleared: 0, stale: false }; },
    reserveAssessment: async (_projectId, intervalSeconds) => {
      record('reserveAssessment', intervalSeconds);
      if (impact.held) return { ok: true, value: { reserved: false, token: null } };
      impact.held = `impact-${++impact.count}`;
      return { ok: true, value: { reserved: true, token: impact.held } };
    },
    releaseAssessment: async (_projectId, token) => {
      record('releaseAssessment', token);
      if (impact.held === token) impact.held = null;
    },
    assessUpdates: async () => { record('assessUpdates', true); return { assessed: 12, stored: 12, stale: 0, dataThrough: '2026-12-03' }; },
    saveRecoveryItem: async (_projectId, input, subject) => { record('saveRecoveryItem', { input, subject });
      return options.monitorCode ? { ok: false, code: options.monitorCode } : { ok: true, value: null }; },
    inspectUrl: async (_config, accessToken, siteUrl, pageUrl) => {
      record('inspectUrl', { accessToken, siteUrl, pageUrl });
      if (options.inspectFails) throw new GoogleApiError(options.inspectFails, 'failed', 429);
      return { page_url: pageUrl, verdict: 'PASS', coverage_state: 'Submitted and indexed', robots_txt_state: 'ALLOWED',
        indexing_state: 'INDEXING_ALLOWED', page_fetch_state: 'SUCCESSFUL', crawled_as: 'MOBILE', last_crawl_time: '2026-12-01T10:00:00Z',
        google_canonical: pageUrl, user_canonical: pageUrl, canonical_match: true };
    },
  };
  const call = async (body: unknown, auth = 'Bearer good') => {
    const response = await handleSearchConsole(new Request('http://localhost/functions/v1/search-console', {
      method: 'POST', headers: { authorization: auth, 'content-type': 'application/json' }, body: JSON.stringify(body) }), deps);
    const text = await response.text();
    return { status: response.status, text, json: JSON.parse(text) as ResponseBody };
  };
  return { deps, calls, call, connection: () => connection, reservation };
}

test('requests need a Clerk token, a known action and a strict body', async () => {
  const { call } = harness();
  assert.equal((await call({ action: 'config' }, 'Bearer bad')).status, 401);
  assert.equal((await call({ action: 'nope' })).status, 400);
  assert.equal((await call({ action: 'start', projectId: PROJECT, extra: 1 })).status, 400);
  assert.equal((await call({ action: 'start', projectId: 'not-a-uuid' })).status, 400);
  assert.equal((await call({ action: 'callback', code: 'short', state: 'x' })).status, 400);
  assert.deepEqual((await call({ action: 'config' })).json, { success: true, configured: true });
});

test('not configured: honest 503 and no state stored', async () => {
  const { call, calls } = harness({ configured: false });
  assert.deepEqual((await call({ action: 'config' })).json, { success: true, configured: false });
  const response = await call({ action: 'start', projectId: PROJECT });
  assert.equal(response.status, 503);
  assert.equal(response.json.error?.code, 'GSC_NOT_CONFIGURED');
  assert.equal(calls.saveState, undefined);
});

test('role checks: viewers are refused; non-members and unknown projects look the same', async () => {
  assert.equal((await harness({ role: 'viewer' }).call({ action: 'sync', projectId: PROJECT })).status, 403);
  const outsider = await harness({ role: null }).call({ action: 'start', projectId: PROJECT });
  const unknown = await harness().call({ action: 'start', projectId: '99999999-9999-4999-8999-999999999999' });
  assert.equal(outsider.status, 404);
  assert.deepEqual(outsider.json, unknown.json);
});

test('start: stores only the hash of a random state with the verifier; the URL carries no secret', async () => {
  const { call, calls } = harness();
  const response = await call({ action: 'start', projectId: PROJECT });
  assert.equal(response.status, 200);
  const url = new URL(String(response.json.authorizationUrl));
  const state = url.searchParams.get('state')!;
  const saved = calls.saveState[0] as StateRecord;
  assert.deepEqual(saved.stateHash, await sha256Bytes(state));
  assert.equal(saved.userId, 'user_1');
  assert.equal(saved.redirectUri, config.redirectUri);
  assert.ok(Date.parse(saved.expiresAt) - Date.parse('2026-12-06T12:00:00Z') <= 15 * 60_000);
  assert.ok(!response.text.includes(saved.codeVerifier));
  assert.ok(!response.text.includes('client-secret'));
});

test('callback: unknown, expired and other-user states are refused before any code exchange', async () => {
  for (const status of ['unknown', 'expired', 'other_user'] as const) {
    const { call, calls } = harness({ consumed: { status } });
    const response = await call({ action: 'callback', code: 'auth-code-123', state: 'a'.repeat(43) });
    assert.equal(response.status, 400);
    assert.equal(calls.exchangeCode, undefined);
  }
});

test('callback: membership is re-checked after Google; the code is exchanged with the stored verifier', async () => {
  const consumed: ConsumedState = { status: 'ok', projectId: PROJECT, organizationId: ORG, codeVerifier: 'v'.repeat(64),
    redirectUri: config.redirectUri };
  const demoted = harness({ consumed, role: 'viewer' });
  assert.equal((await demoted.call({ action: 'callback', code: 'auth-code-123', state: 'a'.repeat(43) })).status, 403);
  assert.equal(demoted.calls.exchangeCode, undefined);

  const { call, calls, connection } = harness({ consumed });
  const response = await call({ action: 'callback', code: 'auth-code-123', state: 'a'.repeat(43) });
  assert.equal(response.status, 200);
  assert.deepEqual(response.json, { success: true, projectId: PROJECT, status: 'authorized' });
  assert.deepEqual(calls.exchangeCode[0], { code: 'auth-code-123', verifier: 'v'.repeat(64) });
  for (const secret of ['refresh-1', 'access-1', 'auth-code-123', 'v'.repeat(64)]) assert.ok(!response.text.includes(secret));
  const stored = connection()!;
  assert.equal(await decryptToken(await importTokenKey(KEY), { ciphertext: fromPgBytea(stored.ciphertext!),
    nonce: fromPgBytea(stored.nonce!), keyVersion: 1 }, tokenContext(stored.id, PROJECT)), 'refresh-1');
});

test('callback: missing scope or refresh token stores nothing and revokes what Google issued', async () => {
  const consumed: ConsumedState = { status: 'ok', projectId: PROJECT, organizationId: ORG, codeVerifier: 'v'.repeat(64),
    redirectUri: config.redirectUri };
  const noScope = harness({ consumed, tokens: { access_token: 'a', refresh_token: 'r', scope: 'openid' } });
  const scopeResponse = await noScope.call({ action: 'callback', code: 'auth-code-123', state: 'a'.repeat(43) });
  assert.equal(scopeResponse.json.error?.code, 'GSC_SCOPE_NOT_GRANTED');
  assert.deepEqual(noScope.calls.revokeToken, ['r']);
  assert.equal(noScope.calls.saveAuthorization, undefined);
  const noRefresh = harness({ consumed, tokens: { access_token: 'a', scope: GSC_SCOPE } });
  assert.equal((await noRefresh.call({ action: 'callback', code: 'auth-code-123', state: 'a'.repeat(43) })).json.error?.code,
    'GOOGLE_NO_REFRESH_TOKEN');
  assert.equal(noRefresh.calls.saveAuthorization, undefined);
});

test('callback: a reconnect keeps the previous property when it is still accessible and starts a sync', async () => {
  const consumed: ConsumedState = { status: 'ok', projectId: PROJECT, organizationId: ORG, codeVerifier: 'v'.repeat(64),
    redirectUri: config.redirectUri };
  const { call, calls } = harness({ consumed, connection: { ...(await sealedConnection('reauth_required')), ciphertext: null, nonce: null,
    keyVersion: null } });
  const response = await call({ action: 'callback', code: 'auth-code-123', state: 'a'.repeat(43) });
  assert.equal(response.json.status, 'active');
  assert.equal((calls.saveAuthorization[0] as { connectionId: string }).connectionId, CONN, 'the connection keeps its id');
  assert.deepEqual(calls.createSyncRun, ['manual']);
});

test('properties and select: live list, only selectable properties, sync started', async () => {
  const { call, calls } = harness({ connection: await sealedConnection('authorized', null) });
  const listed = await call({ action: 'properties', projectId: PROJECT });
  assert.deepEqual((listed.json.properties ?? []).map((item) => [item.siteUrl, item.selectable]),
    [['sc-domain:example.com', true], ['https://other.com/', false]]);
  assert.equal(listed.json.expected, 'https://www.example.com/');
  assert.deepEqual(calls.refreshAccessToken, ['stored-refresh']);
  assert.equal((await call({ action: 'select', projectId: PROJECT, siteUrl: 'https://other.com/' })).json.error?.code, 'PROPERTY_NOT_SELECTABLE');
  assert.equal((await call({ action: 'select', projectId: PROJECT, siteUrl: 'sc-domain:unknown.com' })).status, 404);
  const selected = await call({ action: 'select', projectId: PROJECT, siteUrl: 'sc-domain:example.com' });
  assert.equal(selected.json.status, 'active');
  assert.deepEqual(calls.createSyncRun, ['initial']);
  assert.deepEqual(calls.dispatchSync, [RUN]);
});

test('a revoked authorization moves the connection to reauth_required', async () => {
  const h = harness({ connection: await sealedConnection() });
  h.deps.refreshAccessToken = async () => { throw new GoogleApiError('GOOGLE_AUTH_REVOKED', 'revoked', 400); };
  const response = await h.call({ action: 'properties', projectId: PROJECT });
  assert.equal(response.status, 409);
  assert.equal(response.json.error?.code, 'GSC_REAUTH_REQUIRED');
  assert.deepEqual(h.calls.requireReauthorization, ['GOOGLE_AUTH_REVOKED']);
  assert.equal((await harness({ connection: null }).call({ action: 'properties', projectId: PROJECT })).json.error?.code, 'GSC_NOT_CONNECTED');
});

test('sync: limits map to stable errors; a failed dispatch ends the new run', async () => {
  assert.equal((await harness({ syncCode: 'SL001' }).call({ action: 'sync', projectId: PROJECT })).status, 429);
  assert.equal((await harness({ syncCode: 'SC001' }).call({ action: 'sync', projectId: PROJECT })).json.error?.code, 'GSC_NOT_CONNECTED');
  const failing = harness({ dispatchFails: true });
  assert.equal((await failing.call({ action: 'sync', projectId: PROJECT })).status, 503);
  assert.deepEqual(failing.calls.failSyncRun, ['DISPATCH_FAILED']);
  assert.equal((await harness().call({ action: 'sync', projectId: PROJECT })).status, 202);
});

test('disconnect: revokes at Google, keeps data unless an owner or admin asks to delete it', async () => {
  const editor = harness({ connection: await sealedConnection() });
  assert.equal((await editor.call({ action: 'disconnect', projectId: PROJECT, deleteData: true })).status, 403);
  assert.equal(editor.calls.disconnect, undefined);
  const kept = await editor.call({ action: 'disconnect', projectId: PROJECT, deleteData: false });
  assert.equal(kept.json.revokedAtGoogle, true);
  assert.deepEqual(editor.calls.revokeToken, ['stored-refresh']);
  assert.deepEqual(editor.calls.disconnect, [false]);
  const owner = harness({ role: 'owner', connection: await sealedConnection() });
  assert.equal((await owner.call({ action: 'disconnect', projectId: PROJECT, deleteData: true })).json.dataDeleted, true);
  assert.deepEqual(owner.calls.refreshInsights, [true]);
});

const PAGE_KEY = 'a'.repeat(64);
const OUTSIDE_KEY = 'b'.repeat(64);
const PAGES = { [PAGE_KEY]: 'https://www.example.com/services', [OUTSIDE_KEY]: 'https://elsewhere.org/page' };

test('inspect: validates the key, the property, the scope and the page before any Google request', async () => {
  const { call, calls } = harness({ connection: await sealedConnection(), pages: PAGES });
  assert.equal((await call({ action: 'inspect', projectId: PROJECT, pageKey: 'XYZ' })).status, 400);
  assert.equal((await call({ action: 'inspect', projectId: PROJECT, pageKey: 'c'.repeat(64) })).json.error?.code, 'PAGE_NOT_FOUND');
  assert.equal((await call({ action: 'inspect', projectId: PROJECT, pageKey: OUTSIDE_KEY })).json.error?.code, 'URL_NOT_IN_PROPERTY');
  assert.equal(calls.inspectUrl, undefined);
  assert.equal(calls.reserveInspection, undefined, 'nothing is counted against the quota');

  const noProperty = harness({ connection: await sealedConnection('authorized', null), pages: PAGES });
  assert.equal((await noProperty.call({ action: 'inspect', projectId: PROJECT, pageKey: PAGE_KEY })).json.error?.code, 'GSC_NO_PROPERTY');
  const narrow = harness({ connection: { ...(await sealedConnection()), scope: 'openid email' }, pages: PAGES });
  assert.equal((await narrow.call({ action: 'inspect', projectId: PROJECT, pageKey: PAGE_KEY })).json.error?.code, 'GSC_SCOPE_INSUFFICIENT');
  assert.equal((await harness({ role: 'viewer', connection: await sealedConnection(), pages: PAGES })
    .call({ action: 'inspect', projectId: PROJECT, pageKey: PAGE_KEY })).status, 403);
});

test('inspect: one request with the stored property; the result is stored and never returned raw', async () => {
  const { call, calls } = harness({ connection: await sealedConnection(), pages: PAGES });
  const response = await call({ action: 'inspect', projectId: PROJECT, pageKey: PAGE_KEY, force: true });
  assert.equal(response.status, 200);
  assert.deepEqual(response.json, { success: true, cached: false, verdict: 'PASS' });
  assert.deepEqual(calls.reserveInspection, [{ pageKey: PAGE_KEY, force: true }]);
  assert.deepEqual(calls.inspectUrl, [{ accessToken: 'access-2', siteUrl: 'sc-domain:example.com', pageUrl: 'https://www.example.com/services' }]);
  assert.equal((calls.storeInspection[0] as { subject: string }).subject, 'user_1');
  assert.ok(!response.text.includes('https://www.example.com/services'));
});

test('inspect: cache hits, quota and Google failures', async () => {
  const cached = harness({ connection: await sealedConnection(), pages: PAGES,
    reserve: { ok: true, value: { reserved: false, inspectedAt: '2026-12-06T11:00:00Z' } } });
  const hit = await cached.call({ action: 'inspect', projectId: PROJECT, pageKey: PAGE_KEY });
  assert.deepEqual(hit.json, { success: true, cached: true, inspectedAt: '2026-12-06T11:00:00Z' });
  assert.equal(cached.calls.inspectUrl, undefined);

  const limited = harness({ connection: await sealedConnection(), pages: PAGES, reserve: { ok: false, code: 'IQ001' } });
  const refused = await limited.call({ action: 'inspect', projectId: PROJECT, pageKey: PAGE_KEY });
  assert.equal(refused.status, 429);
  assert.equal(refused.json.error?.code, 'INSPECTION_LIMIT_REACHED');

  const failing = harness({ connection: await sealedConnection(), pages: PAGES, inspectFails: 'GSC_QUOTA_EXCEEDED' });
  const failed = await failing.call({ action: 'inspect', projectId: PROJECT, pageKey: PAGE_KEY });
  assert.ok(failed.status >= 400);
  assert.deepEqual(failing.calls.inspectionFailed, ['GSC_QUOTA_EXCEEDED']);
  assert.equal(failing.calls.storeInspection, undefined);
});

test('settings: only known thresholds within their bounds are saved', async () => {
  const { call, calls } = harness();
  assert.equal((await call({ action: 'settings', projectId: PROJECT, thresholds: { min_query_impressions: 5 } })).status, 400);
  assert.equal((await call({ action: 'settings', projectId: PROJECT, thresholds: { unknown_key: 50 } })).status, 400);
  assert.equal((await call({ action: 'settings', projectId: PROJECT, thresholds: { change_drop_ratio: 1.5 } })).status, 400);
  assert.equal(calls.saveSettings, undefined);
  const saved = await call({ action: 'settings', projectId: PROJECT, thresholds: { min_query_impressions: 40, change_drop_ratio: 0.5 } });
  assert.equal(saved.status, 200);
  assert.deepEqual(calls.saveSettings, [{ min_query_impressions: 40, change_drop_ratio: 0.5 }]);
  assert.equal((await harness({ role: 'viewer' }).call({ action: 'settings', projectId: PROJECT, thresholds: {} })).status, 403);
});

test('refresh_insights is rate limited per project', async () => {
  const h = harness();
  h.deps.lastInsightsAt = async () => '2026-12-06T11:59:30Z';
  assert.equal((await h.call({ action: 'refresh_insights', projectId: PROJECT })).status, 429);
  h.deps.lastInsightsAt = async () => '2026-12-06T11:00:00Z';
  assert.equal((await h.call({ action: 'refresh_insights', projectId: PROJECT })).status, 200);
});

const EVENT = '9b2f7c1e-3d4a-4b5c-8d6e-7f8091a2b3c4';

test('monitoring_settings: strict schedule and bounded thresholds; the role is enforced by the handler and SQL', async () => {
  const { call, calls } = harness();
  const base = { action: 'monitoring_settings', projectId: PROJECT, enabled: true, frequency: 'daily' };
  assert.equal((await call({ ...base, frequency: 'hourly', thresholds: {} })).status, 400);
  assert.equal((await call({ ...base, thresholds: { change_ratio: 0.05 } })).status, 400, 'below the bound');
  assert.equal((await call({ ...base, thresholds: { site_min_clicks: 2.5 } })).status, 400, 'whole numbers only');
  assert.equal((await call({ ...base, thresholds: { unknown: 1 } })).status, 400);
  assert.equal(calls.saveMonitoring, undefined);
  const saved = await call({ ...base, frequency: 'weekly', thresholds: { change_ratio: 0.3 } });
  assert.equal(saved.status, 200);
  assert.deepEqual(calls.saveMonitoring, [{ input: { enabled: true, frequency: 'weekly', thresholds: { change_ratio: 0.3 } }, subject: 'user_1' }]);
  assert.equal((await harness({ role: 'viewer' }).call({ ...base, thresholds: {} })).status, 403);
  assert.equal((await harness({ monitorCode: 'MS001' }).call({ ...base, thresholds: {} })).status, 403, 'SQL role re-check maps to 403');
});

test('event_status: validated status and note; unknown events are 404', async () => {
  const { call, calls } = harness();
  assert.equal((await call({ action: 'event_status', projectId: PROJECT, eventId: 'x', status: 'resolved' })).status, 400);
  assert.equal((await call({ action: 'event_status', projectId: PROJECT, eventId: EVENT, status: 'fixed' })).status, 400);
  assert.equal((await call({ action: 'event_status', projectId: PROJECT, eventId: EVENT, status: 'ignored', note: 'n'.repeat(501) })).status, 400);
  const ok = await call({ action: 'event_status', projectId: PROJECT, eventId: EVENT, status: 'resolved', note: '  Title restored  ' });
  assert.equal(ok.status, 200);
  assert.deepEqual(calls.setEventStatus, [{ eventId: EVENT, status: 'resolved', subject: 'user_1', note: 'Title restored' }]);
  assert.equal((await harness({ monitorCode: 'P0002' }).call({ action: 'event_status', projectId: PROJECT, eventId: EVENT, status: 'resolved' })).status, 404);
  assert.equal((await harness({ role: 'viewer' }).call({ action: 'event_status', projectId: PROJECT, eventId: EVENT, status: 'resolved' })).status, 403);
});

test('evaluate_monitoring: re-evaluates collected data after claiming the 2-minute reservation', async () => {
  const h = harness();
  const response = await h.call({ action: 'evaluate_monitoring', projectId: PROJECT });
  assert.equal(response.status, 200);
  assert.deepEqual(h.calls.reserveEvaluation, [120]);
  assert.equal(h.calls.refreshAccessToken, undefined, 'no Google request');
  const again = await h.call({ action: 'evaluate_monitoring', projectId: PROJECT });
  assert.equal(again.status, 429, 'the reservation holds after a successful evaluation');
  assert.equal(again.json.error?.code, 'MONITORING_RECENTLY_EVALUATED');
  assert.equal(h.calls.evaluateMonitoring?.length, 1);
  assert.equal(h.calls.releaseEvaluation, undefined, 'a successful evaluation keeps its reservation');
});

test('evaluate_monitoring: simultaneous requests run one evaluation; the others get 429', async () => {
  const h = harness();
  const replies = await Promise.all(Array.from({ length: 5 }, () => h.call({ action: 'evaluate_monitoring', projectId: PROJECT })));
  assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 429, 429, 429, 429]);
  assert.equal(h.calls.evaluateMonitoring?.length, 1, 'one evaluation for five requests');
});

test('evaluate_monitoring: a failed evaluation releases its own reservation; a failed reservation runs nothing', async () => {
  const h = harness();
  h.deps.evaluateMonitoring = async () => { throw new Error('db down'); };
  assert.equal((await h.call({ action: 'evaluate_monitoring', projectId: PROJECT })).status, 503);
  assert.deepEqual(h.calls.releaseEvaluation, ['token-1'], 'released with the token it was given');
  h.deps.evaluateMonitoring = async () => ({ outcome: 'evaluated', dataThrough: '2026-12-03', opened: 0, updated: 0, cleared: 0, stale: false });
  assert.equal((await h.call({ action: 'evaluate_monitoring', projectId: PROJECT })).status, 200, 'the person can retry at once');

  const broken = harness();
  broken.deps.reserveEvaluation = async () => ({ ok: false, code: null });
  assert.equal((await broken.call({ action: 'evaluate_monitoring', projectId: PROJECT })).status, 503);
  assert.equal(broken.calls.evaluateMonitoring, undefined, 'no evaluation without a reservation');

  const releaseFails = harness();
  releaseFails.deps.evaluateMonitoring = async () => { throw new Error('db down'); };
  releaseFails.deps.releaseEvaluation = async () => { throw new Error('db still down'); };
  assert.equal((await releaseFails.call({ action: 'evaluate_monitoring', projectId: PROJECT })).status, 503,
    'a failed release is not an error for the person: the reservation expires');
});
test('assess_updates: assesses stored data after claiming the reservation; parallel requests run one assessment', async () => {
  const h = harness();
  const replies = await Promise.all(Array.from({ length: 4 }, () => h.call({ action: 'assess_updates', projectId: PROJECT })));
  assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 429, 429, 429]);
  assert.equal(h.calls.assessUpdates?.length, 1);
  assert.deepEqual(h.calls.reserveAssessment, [120, 120, 120, 120]);
  assert.equal(h.calls.refreshAccessToken, undefined, 'no Google request');
  assert.equal((await harness({ role: 'viewer' }).call({ action: 'assess_updates', projectId: PROJECT })).status, 403);

  const failing = harness();
  failing.deps.assessUpdates = async () => { throw new Error('db down'); };
  assert.equal((await failing.call({ action: 'assess_updates', projectId: PROJECT })).status, 503);
  assert.deepEqual(failing.calls.releaseAssessment, ['impact-1'], 'a failed assessment gives its reservation back');
});

test('recovery_item: strict key, status and text; errors map to stable codes; viewers are refused', async () => {
  const { call, calls } = harness();
  const base = { action: 'recovery_item', projectId: PROJECT, updateId: EVENT, key: 'page:abcdef0123456789', status: 'dismissed' };
  assert.equal((await call({ ...base, key: 'Bad Key' })).status, 400);
  assert.equal((await call({ ...base, status: 'task_created' })).status, 400, 'a task link is recorded only by task creation');
  assert.equal((await call({ ...base, note: 'n'.repeat(501) })).status, 400);
  const ok = await call({ ...base, note: '  Not relevant for us  ', actionText: 'Rewrite the intro' });
  assert.equal(ok.status, 200);
  assert.deepEqual(calls.saveRecoveryItem, [{ input: { updateId: EVENT, key: 'page:abcdef0123456789', status: 'dismissed',
    actionText: 'Rewrite the intro', note: 'Not relevant for us' }, subject: 'user_1' }]);
  assert.equal((await harness({ monitorCode: 'P0002' }).call(base)).status, 404);
  assert.equal((await harness({ monitorCode: 'RC001' }).call(base)).status, 409);
  assert.equal((await harness({ monitorCode: 'MS001' }).call(base)).status, 403);
  assert.equal((await harness({ role: 'viewer' }).call(base)).status, 403);
});