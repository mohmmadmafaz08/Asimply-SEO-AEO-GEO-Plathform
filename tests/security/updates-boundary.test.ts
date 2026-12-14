import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

// M8 security probes over HTTP against the LOCAL Supabase stack: official updates (shared by every tenant), impact
// assessments and recovery decisions (per project), and the M8 service-role functions. Two synthetic organizations are
// seeded through the local service-role key (setup and cleanup only). No announcement is created: the probe uses an
// update already ingested from Google's official feed, and skips the update-dependent checks when none exists. The
// ingestion state touched by the lease check is restored afterwards. Refuses any non-local endpoint.

type StackEnv = { API_URL: string; DB_URL: string; JWT_SECRET: string; SERVICE_ROLE_KEY: string; PUBLISHABLE_KEY?: string; ANON_KEY: string };
const env = JSON.parse(execSync('supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) as StackEnv;
const LOCAL = /^(http|postgresql):\/\/[^@/]*@?(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/;
if (!LOCAL.test(env.API_URL) || !LOCAL.test(env.DB_URL)) throw new Error('Refusing to run: the Supabase endpoint is not local');
const api = `${env.API_URL}/rest/v1`;
const publicKey = env.PUBLISHABLE_KEY ?? env.ANON_KEY;

const SECRET = `updsecret${randomUUID().slice(0, 8)}`;
const ids = { orgA: randomUUID(), orgB: randomUUID(), projectA: randomUUID(), projectB: randomUUID() };
const users = { owner: `upd_owner_${ids.orgA.slice(0, 8)}`, editor: `upd_editor_${ids.orgA.slice(0, 8)}`, viewer: `upd_viewer_${ids.orgA.slice(0, 8)}`,
  other: `upd_other_${ids.orgB.slice(0, 8)}` };
let updateId: string | null = null;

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
async function serviceRpc(fn: string, body: unknown): Promise<{ ok: boolean; code: string | null; json: unknown }> {
  const response = await fetch(`${api}/rpc/${fn}`, { method: 'POST',
    headers: { apikey: env.SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body) });
  const json = await response.json().catch(() => null) as { code?: string } | null;
  return { ok: response.ok, code: response.ok ? null : json?.code ?? null, json };
}

const assertDenied = (reply: Reply, label: string) => {
  assert.ok([401, 403, 404].includes(reply.status), `${label}: expected a refusal, got ${reply.status} ${reply.text.slice(0, 160)}`);
  if (reply.status !== 404) assert.equal((reply.json as { code?: string } | null)?.code, '42501', `${label}: permission denied`);
  assert.doesNotMatch(reply.text, new RegExp(SECRET), `${label}: no secret`);
};

function assessment(update: string, outcome: string) {
  return { update_id: update, engine_version: 'impact-v1', update_revision: 1, outcome, stage: 'final', detail: 'Probe.', data_through: '2026-10-20',
    baseline_start: '2026-08-04', baseline_end: '2026-08-31', rollout_start: '2026-09-01', rollout_end: '2026-09-12', post_start: '2026-09-13',
    post_end: '2026-10-10', window_days: 28,
    result: { contributors: { pages: [{ label: `https://upd-a.example/account?session=${SECRET}` }] },
      limitations: [`See https://upd-a.example/x?token=${SECRET}`],
      recovery: { items: [{ key: 'manual-actions', title: 'Check manual actions' }] } } };
}

before(async () => {
  await asService('organizations', [
    { id: ids.orgA, name: 'Updates probe A', company_type: 'SMB', created_by: users.owner },
    { id: ids.orgB, name: 'Updates probe B', company_type: 'SMB', created_by: users.other }]);
  await asService('organization_members', [
    { organization_id: ids.orgA, user_id: users.owner, role: 'owner' }, { organization_id: ids.orgA, user_id: users.editor, role: 'editor' },
    { organization_id: ids.orgA, user_id: users.viewer, role: 'viewer' }, { organization_id: ids.orgB, user_id: users.other, role: 'owner' }]);
  await asService('projects', [
    { id: ids.projectA, organization_id: ids.orgA, name: 'Updates probe A', domain: 'upd-a.example', normalized_url: 'https://upd-a.example/', verification_method: 'html_meta' },
    { id: ids.projectB, organization_id: ids.orgB, name: 'Updates probe B', domain: 'upd-b.example', normalized_url: 'https://upd-b.example/', verification_method: 'html_meta' }]);
  const rows = await asService('search_updates?select=id,revision&order=start_date.desc&limit=1', undefined, 'GET') as { id: string; revision: number }[];
  if (rows.length === 0) return;
  updateId = rows[0].id;
  for (const [project, outcome] of [[ids.projectA, 'decline'], [ids.projectB, 'improvement']] as const) {
    const generation = await asService('rpc/seo_monitoring_begin', { p_project_id: project });
    await asService('rpc/seo_store_update_assessments', { p_project_id: project,
      p_payload: { generation, assessments: [{ ...assessment(updateId, outcome), update_revision: rows[0].revision }] } });
  }
});

after(async () => {
  // Assessments, decisions and reservations cascade from the projects, and projects from their organization.
  await asService(`organizations?id=in.(${ids.orgA},${ids.orgB})`, undefined, 'DELETE');
});

test('no browser role, not even an owner, can call the M8 writers, engine inputs or AI evidence', async () => {
  const update = updateId ?? randomUUID();
  for (const token of [member(users.owner), null]) {
    for (const [fn, body] of [
      ['search_updates_sync_begin', { p_source: 'google_search_status', p_lease_seconds: 60 }],
      ['search_updates_store', { p_source: 'google_search_status', p_token: randomUUID(), p_items: [] }],
      ['search_updates_sync_fail', { p_source: 'google_search_status', p_token: randomUUID(), p_code: 'FEED_HTTP_ERROR' }],
      ['seo_update_site_days', { p_project_id: ids.projectA, p_start: '2026-10-01', p_end: '2026-10-28' }],
      ['seo_update_data_range', { p_project_id: ids.projectA }],
      ['seo_update_impact_evidence', { p_project_id: ids.projectA, p_cs: '2026-10-01', p_ce: '2026-10-28', p_bs: '2026-08-04', p_be: '2026-08-31',
        p_rollout_start: '2026-09-01' }],
      ['seo_impact_reserve', { p_project_id: ids.projectA, p_interval_seconds: 120 }],
      ['seo_impact_release', { p_project_id: ids.projectA, p_token: randomUUID() }],
      ['seo_store_update_assessments', { p_project_id: ids.projectA, p_payload: { generation: 1, assessments: [] } }],
      ['seo_recovery_item_save', { p_project_id: ids.projectA, p_update_id: update, p_key: 'manual-actions', p_status: 'dismissed', p_action: null,
        p_note: null, p_actor: users.owner }],
      ['seo_recovery_task_created', { p_project_id: ids.projectA, p_update_id: update, p_key: 'manual-actions', p_task_id: randomUUID(), p_actor: users.owner }],
      ['seo_update_ai_evidence', { p_project_id: ids.projectA, p_update_id: update }],
    ] as const) assertDenied(await request(`rpc/${fn}`, token, body), `${token ? 'owner' : 'anon'} rpc/${fn}`);
  }
  for (const [path, body, method] of [
    ['search_updates', { source: 'google_search_status', external_id: 'probe1234', kind: 'core_update', title: 'Fabricated', status: 'ongoing',
      started_at: '2026-12-01T00:00:00Z', start_date: '2026-12-01', source_url: 'https://status.search.google.com/x', content_hash: '\\x00' }, 'POST'],
    [`search_updates?id=eq.${update}`, { title: 'Changed' }, 'PATCH'],
    [`search_updates?id=eq.${update}`, undefined, 'DELETE'],
    [`seo_update_assessments?project_id=eq.${ids.projectA}`, { outcome: 'improvement' }, 'PATCH'],
    ['seo_recovery_items', { project_id: ids.projectA, organization_id: ids.orgA, update_id: update, item_key: 'manual-actions', status: 'dismissed',
      updated_by: users.owner }, 'POST'],
    ['search_update_sync?source=eq.google_search_status', { lease_token: randomUUID() }, 'PATCH'],
  ] as const) assertDenied(await request(path, member(users.owner), body, method), `owner ${method} ${path.split('?')[0]}`);
});

test('members read updates and masked assessments; hashes, lease tokens, raw results and actors stay with the service role', async (t) => {
  for (const token of [member(users.owner), member(users.viewer), null]) {
    for (const path of [
      'search_updates?select=content_hash', 'search_update_sync?select=lease_token', 'search_update_revisions?select=previous',
      'seo_update_assessments?select=result', 'seo_update_assessments?select=generation', 'seo_recovery_items?select=updated_by',
      'seo_impact_reservations?select=*', 'seo_update_assessments?select=*',
    ]) assertDenied(await request(path, token), `${token ? 'member' : 'anon'} ${path}`);
  }
  for (const path of ['search_updates?select=id', 'search_update_sync?select=source']) {
    assertDenied(await request(path, null), `anon ${path}`);
  }
  const list = await request('rpc/seo_search_updates', member(users.viewer), { p_project_id: ids.projectA });
  assert.equal(list.status, 200, list.text);
  assert.equal((list.json as { status: string }).status, 'ok');
  assert.doesNotMatch(list.text, new RegExp(SECRET));
  if (!updateId) { t.diagnostic('no official update ingested yet: the detail check is skipped'); return; }
  const detail = await request('rpc/seo_search_update', member(users.viewer), { p_project_id: ids.projectA, p_update_id: updateId });
  assert.equal(detail.status, 200, detail.text);
  assert.equal((detail.json as { assessment: { outcome: string } }).assessment.outcome, 'decline', 'the project reads its own assessment');
  assert.match(detail.text, /session=\*\*\*/, 'page addresses are masked');
  assert.doesNotMatch(detail.text, new RegExp(SECRET), 'no secret in the result');
});

test('another organization sees the shared update but never this project\'s assessment or decisions', async (t) => {
  const other = member(users.other);
  for (const [fn, body] of [
    ['seo_search_updates', { p_project_id: ids.projectA }], ['seo_search_update', { p_project_id: ids.projectA, p_update_id: updateId ?? randomUUID() }],
  ] as const) {
    const reply = await request(`rpc/${fn}`, other, body);
    assert.equal(reply.status, 200, `${fn}: ${reply.text}`);
    assert.deepEqual(reply.json, { status: 'not_found' }, `${fn}: another tenant's project is not found`);
  }
  for (const path of [`seo_update_assessments?select=id&project_id=eq.${ids.projectA}`, `seo_recovery_items?select=id&project_id=eq.${ids.projectA}`]) {
    const listed = await request(path, other);
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.json, [], `RLS hides ${path.split('?')[0]}`);
  }
  if (!updateId) { t.diagnostic('no official update ingested yet: the shared-update check is skipped'); return; }
  const own = await request('rpc/seo_search_update', other, { p_project_id: ids.projectB, p_update_id: updateId });
  assert.equal((own.json as { assessment: { outcome: string } }).assessment.outcome, 'improvement', 'B reads only its own assessment of the same update');
  assert.doesNotMatch(own.text, new RegExp(SECRET));
});

test('recovery decisions: editors decide on known items; viewers and other tenants cannot', async (t) => {
  if (!updateId) { t.skip('no official update ingested yet'); return; }
  const save = (actor: string, key = 'manual-actions') => serviceRpc('seo_recovery_item_save', { p_project_id: ids.projectA, p_update_id: updateId,
    p_key: key, p_status: 'dismissed', p_action: null, p_note: 'Checked.', p_actor: actor });
  assert.equal((await save(users.viewer)).code, 'MS001', 'a viewer is refused');
  assert.equal((await save(users.other)).code, 'MS001', 'another tenant is refused');
  assert.equal((await save(users.editor, 'invented-item')).code, 'P0002', 'an unknown item is refused');
  const saved = await save(users.editor);
  assert.ok(saved.ok, JSON.stringify(saved));
  const rows = await request(`seo_recovery_items?select=item_key,status,note&project_id=eq.${ids.projectA}`, member(users.viewer));
  assert.deepEqual(rows.json, [{ item_key: 'manual-actions', status: 'dismissed', note: 'Checked.' }]);
});

test('simultaneous manual assessment requests: exactly one reserves the assessment', async () => {
  const replies = await Promise.all(Array.from({ length: 10 }, () =>
    serviceRpc('seo_impact_reserve', { p_project_id: ids.projectB, p_interval_seconds: 120 })));
  assert.ok(replies.every((reply) => reply.ok), JSON.stringify(replies));
  assert.equal(replies.filter((reply) => (reply.json as { reserved: boolean }).reserved).length, 1, 'one reservation among ten requests');
});

test('simultaneous ingestions: exactly one receives the lease (the ingestion state is restored afterwards)', async (t) => {
  const state = await asService('search_update_sync?select=*&source=eq.google_search_status', undefined, 'GET') as Record<string, unknown>[];
  const lease = state[0]?.lease_until as string | null | undefined;
  if (lease && new Date(lease).getTime() > Date.now()) { t.skip('an ingestion is running'); return; }
  try {
    const replies = await Promise.all(Array.from({ length: 10 }, () =>
      serviceRpc('search_updates_sync_begin', { p_source: 'google_search_status', p_lease_seconds: 30 })));
    assert.ok(replies.every((reply) => reply.ok), JSON.stringify(replies));
    assert.equal(replies.filter((reply) => typeof reply.json === 'string').length, 1, 'one lease among ten requests');
  } finally {
    if (state[0]) {
      const { source: _source, ...previous } = state[0];
      await asService('search_update_sync?source=eq.google_search_status', previous, 'PATCH');
    } else {
      await asService('search_update_sync?source=eq.google_search_status', undefined, 'DELETE');
    }
  }
});

test('the search-console Edge Function refuses update actions without a valid Clerk token', async (t) => {
  const call = (token: string | null) => fetch(`${env.API_URL}/functions/v1/search-console`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: publicKey, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ action: 'assess_updates', projectId: ids.projectA }) });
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
});
