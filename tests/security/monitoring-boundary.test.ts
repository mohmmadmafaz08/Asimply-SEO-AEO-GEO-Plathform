import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

// M7 security probes over HTTP against the LOCAL Supabase stack: performance events, their history, monitoring
// settings, monitored pages and the monitoring functions. Two synthetic organizations are seeded through the local
// service-role key (setup and cleanup only), with a marker secret in the raw page URL and the raw evidence of an event.
// Members read masked display values through the security-invoker RPCs only; every write except monitored pages and
// keyword groups goes through service-role functions. Refuses any non-local endpoint.

type StackEnv = { API_URL: string; DB_URL: string; JWT_SECRET: string; SERVICE_ROLE_KEY: string; PUBLISHABLE_KEY?: string; ANON_KEY: string };
const env = JSON.parse(execSync('supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) as StackEnv;
const LOCAL = /^(http|postgresql):\/\/[^@/]*@?(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/;
if (!LOCAL.test(env.API_URL) || !LOCAL.test(env.DB_URL)) throw new Error('Refusing to run: the Supabase endpoint is not local');
const api = `${env.API_URL}/rest/v1`;
const publicKey = env.PUBLISHABLE_KEY ?? env.ANON_KEY;

const SECRET = `monsecret${randomUUID().slice(0, 8)}`;
const ids = { orgA: randomUUID(), orgB: randomUUID(), projectA: randomUUID(), projectB: randomUUID() };
const users = { owner: `mon_owner_${ids.orgA.slice(0, 8)}`, editor: `mon_editor_${ids.orgA.slice(0, 8)}`, viewer: `mon_viewer_${ids.orgA.slice(0, 8)}`,
  other: `mon_other_${ids.orgB.slice(0, 8)}` };
const PAGE_KEY = createHash('sha256').update(`page-${ids.projectA}`).digest('hex');
let eventId = '';

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function sign(payload: Record<string, unknown>): string {
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}`;
  return `${body}.${createHmac('sha256', env.JWT_SECRET).update(body).digest('base64url')}`;
}
const now = () => Math.floor(Date.now() / 1000);
const member = (sub: string) => sign({ sub, role: 'authenticated', aud: 'authenticated', iat: now(), exp: now() + 600 });

type Reply = { status: number; text: string; json: unknown };
async function request(path: string, token: string | null, body?: unknown, method?: string): Promise<Reply> {
  const response = await fetch(`${api}/${path}`, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: { apikey: publicKey, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json: unknown = null;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: response.status, text, json };
}
async function asService(path: string, body: unknown, method = 'POST'): Promise<unknown> {
  const response = await fetch(`${api}/${path}`, {
    method, headers: { apikey: env.SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`fixture ${path}: ${response.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

const assertDenied = (reply: Reply, label: string) => {
  assert.ok([401, 403, 404].includes(reply.status), `${label}: expected a refusal, got ${reply.status} ${reply.text.slice(0, 160)}`);
  if (reply.status !== 404) assert.equal((reply.json as { code?: string } | null)?.code, '42501', `${label}: permission denied`);
  assert.doesNotMatch(reply.text, new RegExp(SECRET), `${label}: no secret`);
};

before(async () => {
  await asService('organizations', [
    { id: ids.orgA, name: 'Monitoring probe A', company_type: 'SMB', created_by: users.owner },
    { id: ids.orgB, name: 'Monitoring probe B', company_type: 'SMB', created_by: users.other }]);
  await asService('organization_members', [
    { organization_id: ids.orgA, user_id: users.owner, role: 'owner' }, { organization_id: ids.orgA, user_id: users.editor, role: 'editor' },
    { organization_id: ids.orgA, user_id: users.viewer, role: 'viewer' }, { organization_id: ids.orgB, user_id: users.other, role: 'owner' }]);
  await asService('projects', [
    { id: ids.projectA, organization_id: ids.orgA, name: 'Monitoring probe A', domain: 'mon-a.example', normalized_url: 'https://mon-a.example/', verification_method: 'html_meta' },
    { id: ids.projectB, organization_id: ids.orgB, name: 'Monitoring probe B', domain: 'mon-b.example', normalized_url: 'https://mon-b.example/', verification_method: 'html_meta' }]);
  const page = `https://mon-a.example/account?session=${SECRET}`;
  const generation = await asService('rpc/seo_monitoring_begin', { p_project_id: ids.projectA });
  await asService('rpc/seo_store_monitoring', { p_project_id: ids.projectA, p_payload: {
    generation,
    state: { rule_version: 'monitor-v1', outcome: 'evaluated', detail: 'Probe.', data_through: '2026-11-29', current_start: '2026-11-23', current_end: '2026-11-29',
      baseline_start: '2026-11-16', baseline_end: '2026-11-22', subjects_evaluated: 2, thresholds: {} },
    detected: [{ fingerprint: createHash('sha256').update(`fp-${ids.projectA}`).digest('hex'), rule_version: 'monitor-v1', scope: 'page', metric: 'clicks',
      direction: 'decline', subject_key: PAGE_KEY, subject_query: null, subject_page: page, monitored: false, severity: 'high', severity_basis: 'Probe.',
      persistence: 'this_week', current_start: '2026-11-23', current_end: '2026-11-29', baseline_start: '2026-11-16', baseline_end: '2026-11-22',
      previous_value: 100, current_value: 20, absolute_change: -80, relative_change: -0.8, days_consistent: 7, data_as_of: '2026-11-29',
      evidence: { pages: [{ side: 'decline', label: page, key: PAGE_KEY, page_key: PAGE_KEY }], steps: [`See ${page} for details.`] } }],
    evaluated: [] } });
  const rows = await asService(`seo_performance_events?select=id&project_id=eq.${ids.projectA}`, undefined, 'GET') as { id: string }[];
  eventId = rows[0].id;
});

after(async () => {
  // Events, history, state, settings and monitored pages cascade from the projects, and projects from their organization.
  await asService(`organizations?id=in.(${ids.orgA},${ids.orgB})`, undefined, 'DELETE');
});

test('members read masked alerts through the RPCs; raw URLs, raw evidence and actor identities stay with the service role', async () => {
  for (const token of [member(users.owner), member(users.viewer), null]) {
    for (const path of [
      'seo_performance_events?select=*', 'seo_performance_events?select=subject_page', 'seo_performance_events?select=evidence',
      'seo_performance_event_history?select=actor', 'seo_monitoring_settings?select=updated_by', 'seo_performance_event_history?select=*',
    ]) assertDenied(await request(path, token), `${token ? 'member' : 'anon'} ${path}`);
  }
  const detail = await request('rpc/seo_event', member(users.viewer), { p_project_id: ids.projectA, p_event_id: eventId });
  assert.equal(detail.status, 200, detail.text);
  assert.equal((detail.json as { status: string }).status, 'ok');
  assert.match(detail.text, /session=\*\*\*/, 'the page address is shown masked');
  assert.doesNotMatch(detail.text, new RegExp(SECRET), 'neither the subject page nor the evidence reveals the secret');
  for (const [fn, body] of [['seo_events', { p_project_id: ids.projectA }], ['seo_monitoring_status', { p_project_id: ids.projectA }]] as const) {
    const reply = await request(`rpc/${fn}`, member(users.viewer), body);
    assert.equal(reply.status, 200, `${fn}: ${reply.text}`);
    assert.doesNotMatch(reply.text, new RegExp(SECRET), `${fn}: no secret`);
  }
});

test('another organization cannot see the alerts, status or monitored items of a project', async () => {
  const other = member(users.other);
  for (const [fn, body] of [
    ['seo_event', { p_project_id: ids.projectA, p_event_id: eventId }], ['seo_events', { p_project_id: ids.projectA }],
    ['seo_monitoring_status', { p_project_id: ids.projectA }], ['seo_monitored', { p_project_id: ids.projectA, p_start: '2026-11-01', p_end: '2026-11-28' }],
  ] as const) {
    const reply = await request(`rpc/${fn}`, other, body);
    assert.equal(reply.status, 200, `${fn}: ${reply.text}`);
    assert.deepEqual(reply.json, { status: 'not_found' }, `${fn}: another tenant's project is not found`);
  }
  const listed = await request(`seo_performance_events?select=id&project_id=eq.${ids.projectA}`, other);
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.json, [], 'RLS hides the rows entirely');
  // The event id of another tenant does not resolve inside the caller's own project either.
  const crossed = await request('rpc/seo_event', other, { p_project_id: ids.projectB, p_event_id: eventId });
  assert.deepEqual(crossed.json, { status: 'not_found' });
});

test('no browser role, not even an owner, can call the monitoring writers, engine inputs or investigation functions', async () => {
  for (const token of [member(users.owner), null]) {
    for (const [fn, body] of [
      ['seo_store_monitoring', { p_project_id: ids.projectA, p_payload: { state: {}, detected: [], evaluated: [] } }],
      ['seo_event_set_status', { p_project_id: ids.projectA, p_event_id: eventId, p_status: 'ignored', p_actor: users.owner, p_note: null }],
      ['seo_save_monitoring', { p_project_id: ids.projectA, p_enabled: false, p_frequency: 'weekly', p_thresholds: {}, p_actor: users.owner }],
      ['seo_event_task_created', { p_project_id: ids.projectA, p_event_id: eventId, p_task_id: randomUUID(), p_actor: users.owner }],
      ['seo_monitoring_due', { p_limit: 10 }],
      ['seo_monitoring_inputs', { p_project_id: ids.projectA, p_end: '2026-11-29' }],
      ['seo_event_investigation', { p_project_id: ids.projectA, p_scope: 'site', p_subject: null, p_cs: '2026-11-23', p_ce: '2026-11-29',
        p_bs: '2026-11-16', p_be: '2026-11-22' }],
      ['seo_event_ai_evidence', { p_project_id: ids.projectA, p_event_id: eventId }],
      ['seo_monitoring_begin', { p_project_id: ids.projectA }],
      ['seo_monitoring_reserve', { p_project_id: ids.projectA, p_interval_seconds: 120 }],
      ['seo_monitoring_release', { p_project_id: ids.projectA, p_token: randomUUID() }],
    ] as const) assertDenied(await request(`rpc/${fn}`, token, body), `${token ? 'owner' : 'anon'} rpc/${fn}`);
  }
  for (const [path, body, method] of [
    [`seo_performance_events?id=eq.${eventId}`, { status: 'ignored' }, 'PATCH'],
    ['seo_performance_event_history', { event_id: eventId, project_id: ids.projectA, organization_id: ids.orgA, kind: 'status', to_status: 'ignored', actor: 'x' }, 'POST'],
    [`seo_performance_event_history?event_id=eq.${eventId}`, undefined, 'DELETE'],
    ['seo_monitoring_settings', { project_id: ids.projectA, organization_id: ids.orgA, enabled: false }, 'POST'],
  ] as const) assertDenied(await request(path, member(users.owner), body, method), `owner ${method} ${path.split('?')[0]}`);
  const still = await asService(`seo_performance_events?select=status&id=eq.${eventId}`, undefined, 'GET');
  assert.deepEqual(still, [{ status: 'new' }], 'the refused calls changed nothing');
});

test('monitored pages: editors of the project add and remove them; viewers and other tenants cannot', async () => {
  const row = { project_id: ids.projectA, organization_id: ids.orgA, page_key: `\\x${PAGE_KEY}` };
  const viewer = await request('seo_monitored_pages', member(users.viewer), row);
  assert.ok([401, 403].includes(viewer.status), `viewer insert refused: ${viewer.status}`);
  const other = await request('seo_monitored_pages', member(users.other), row);
  assert.ok([401, 403].includes(other.status), `other tenant insert refused: ${other.status}`);
  const spoofed = await request('seo_monitored_pages', member(users.editor), { ...row, created_by: users.owner });
  assert.ok([401, 403].includes(spoofed.status), 'created_by cannot be chosen by the browser');
  const added = await request('seo_monitored_pages?select=id', member(users.editor), row);
  assert.equal(added.status, 201, added.text);
  const id = (added.json as { id: string }[])[0].id;
  const foreignDelete = await request(`seo_monitored_pages?id=eq.${id}`, member(users.other), undefined, 'DELETE');
  assert.deepEqual(foreignDelete.json, [], 'another tenant deletes nothing');
  const viewerDelete = await request(`seo_monitored_pages?id=eq.${id}`, member(users.viewer), undefined, 'DELETE');
  assert.deepEqual(viewerDelete.json, [], 'a viewer deletes nothing');
  const removed = await request(`seo_monitored_pages?id=eq.${id}&select=id`, member(users.editor), undefined, 'DELETE');
  assert.deepEqual(removed.json, [{ id }]);
});

// Concurrency: each request below is its own PostgREST transaction, sent at the same time.
async function serviceRpc(fn: string, body: unknown): Promise<{ ok: boolean; code: string | null; json: unknown }> {
  const response = await fetch(`${api}/rpc/${fn}`, { method: 'POST',
    headers: { apikey: env.SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body) });
  const json = await response.json().catch(() => null) as { code?: string } | null;
  return { ok: response.ok, code: response.ok ? null : json?.code ?? null, json };
}

test('simultaneous manual evaluation requests: exactly one reserves the evaluation', async () => {
  // Project B has no evaluation yet, so only the reservation decides.
  const replies = await Promise.all(Array.from({ length: 10 }, () =>
    serviceRpc('seo_monitoring_reserve', { p_project_id: ids.projectB, p_interval_seconds: 120 })));
  assert.ok(replies.every((reply) => reply.ok), JSON.stringify(replies));
  assert.equal(replies.filter((reply) => (reply.json as { reserved: boolean }).reserved).length, 1, 'one reservation among ten requests');
});

test('simultaneous scheduled runs: the organization limit (10 in 24 hours) holds at creation', async () => {
  const orgC = randomUUID();
  const projects = Array.from({ length: 12 }, () => randomUUID());
  await asService('organizations', [{ id: orgC, name: 'Monitoring probe C', company_type: 'SMB', created_by: users.owner }]);
  try {
    await asService('projects', projects.map((id, i) => ({ id, organization_id: orgC, name: `Probe C${i}`, domain: `mon-c${i}.example`,
      normalized_url: `https://mon-c${i}.example/`, verification_method: 'html_meta' })));
    await asService('gsc_connections', projects.map((id, i) => ({ project_id: id, organization_id: orgC, status: 'active',
      property_url: `sc-domain:mon-c${i}.example`, property_type: 'domain', permission_level: 'siteOwner', refresh_token_ciphertext: '\\x0102030405',
      refresh_token_nonce: '\\x000102030405060708090a0b', key_version: 1, connected_by: users.owner, property_selected_at: new Date().toISOString() })));
    const replies = await Promise.all(projects.map((id) =>
      serviceRpc('seo_create_sync_run', { p_project_id: id, p_actor: 'asimply', p_trigger: 'scheduled' })));
    assert.equal(replies.filter((reply) => reply.ok && (reply.json as { created: boolean }).created).length, 10, JSON.stringify(replies));
    assert.equal(replies.filter((reply) => reply.code === 'SL002').length, 2, 'the other two are refused with SL002');
    const runs = await asService(`gsc_sync_runs?select=id&organization_id=eq.${orgC}&trigger=eq.scheduled`, undefined, 'GET') as unknown[];
    assert.equal(runs.length, 10, 'ten scheduled runs exist');
  } finally {
    await asService(`organizations?id=eq.${orgC}`, undefined, 'DELETE');
  }
});

test('the search-console Edge Function refuses monitoring actions without a valid Clerk token', async (t) => {
  const call = (token: string | null) => fetch(`${env.API_URL}/functions/v1/search-console`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: publicKey, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ action: 'event_status', projectId: ids.projectA, eventId, status: 'ignored' }) });
  let reply: Response;
  try {
    reply = await call(null);
  } catch {
    t.skip('Edge Functions are not being served (npm run dev:backend)');
    return;
  }
  if (reply.status === 503 && !(await reply.clone().text()).includes('CLERK')) {
    t.skip('Edge Functions are not being served (npm run dev:backend)');
    return;
  }
  assert.equal(reply.status, 401);
  assert.equal((await call(member(users.owner))).status, 401, 'a Supabase-signed token is not a Clerk token');
  const still = await asService(`seo_performance_events?select=status&id=eq.${eventId}`, undefined, 'GET');
  assert.deepEqual(still, [{ status: 'new' }]);
});
