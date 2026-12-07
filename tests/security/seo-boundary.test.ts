import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

// M5 security probes over HTTP against the LOCAL Supabase stack: the Search Console and SEO Intelligence tables and
// RPCs. Two synthetic organizations are seeded through the local service-role key (setup and cleanup only) with a
// synthetic secret placed in the stored token, OAuth state, raw page URLs and raw evidence. Refuses any non-local
// endpoint. The signing secret is read at run time and never printed or written.

type StackEnv = { API_URL: string; DB_URL: string; JWT_SECRET: string; SERVICE_ROLE_KEY: string; PUBLISHABLE_KEY?: string; ANON_KEY: string };
const env = JSON.parse(execSync('supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) as StackEnv;
const LOCAL = /^(http|postgresql):\/\/[^@/]*@?(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/;
if (!LOCAL.test(env.API_URL) || !LOCAL.test(env.DB_URL)) throw new Error('Refusing to run: the Supabase endpoint is not local');
const api = `${env.API_URL}/rest/v1`;
const publicKey = env.PUBLISHABLE_KEY ?? env.ANON_KEY;

const SECRET = `s3cret${randomUUID().slice(0, 8)}`;
const VERIFIER = `v${randomBytes(32).toString('hex')}`;
const ids = { orgA: randomUUID(), orgB: randomUUID(), projectA: randomUUID(), projectB: randomUUID(), connA: randomUUID(), recA: randomUUID() };
const users = { viewer: `seo_viewer_${ids.orgA.slice(0, 8)}`, editor: `seo_editor_${ids.orgA.slice(0, 8)}`, other: `seo_other_${ids.orgB.slice(0, 8)}` };
const DAY = '2026-11-30';
const range = { p_search_type: 'web', p_start: DAY, p_end: DAY };

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function sign(payload: Record<string, unknown>): string {
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}`;
  return `${body}.${createHmac('sha256', env.JWT_SECRET).update(body).digest('base64url')}`;
}
const now = () => Math.floor(Date.now() / 1000);
const member = (sub: string) => sign({ sub, role: 'authenticated', aud: 'authenticated', iat: now(), exp: now() + 600 });
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const bytea = (hexText: string) => `\\x${hexText}`;
const secretUrl = (path: string) => `https://sec.example${path}?token=${SECRET}`;

type Reply = { status: number; text: string; json: unknown };
async function request(path: string, token: string | null, init: { method?: string; body?: unknown } = {}): Promise<Reply> {
  const response = await fetch(`${api}/${path}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers: { apikey: publicKey, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await response.text();
  let json: unknown = null;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: response.status, text, json };
}
const asService = (path: string, body: unknown, method = 'POST') =>
  fetch(`${api}/${path}`, {
    method, headers: { apikey: env.SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then(async (response) => { if (!response.ok) throw new Error(`fixture ${path}: ${response.status} ${await response.text()}`); });

const code = (reply: Reply) => (reply.json as { code?: string } | null)?.code;
const clean = (reply: Reply, label: string) => {
  assert.doesNotMatch(reply.text, new RegExp(SECRET), `${label}: no secret`);
  assert.doesNotMatch(reply.text, new RegExp(VERIFIER), `${label}: no PKCE verifier`);
};
const assertDenied = (reply: Reply, label: string) => {
  assert.ok(reply.status === 401 || reply.status === 403 || reply.status === 404, `${label}: expected a refusal, got ${reply.status}`);
  if (reply.status !== 404) assert.equal(code(reply), '42501', `${label}: permission denied`);
  clean(reply, label);
};

before(async () => {
  await asService('organizations', [
    { id: ids.orgA, name: 'SEO probe A', company_type: 'SMB', created_by: users.editor },
    { id: ids.orgB, name: 'SEO probe B', company_type: 'SMB', created_by: users.other }]);
  await asService('organization_members', [
    { organization_id: ids.orgA, user_id: users.viewer, role: 'viewer' }, { organization_id: ids.orgA, user_id: users.editor, role: 'editor' },
    { organization_id: ids.orgB, user_id: users.other, role: 'editor' }]);
  await asService('projects', [
    { id: ids.projectA, organization_id: ids.orgA, name: 'SEO probe A', domain: 'sec.example', normalized_url: 'https://sec.example/', verification_method: 'html_meta' },
    { id: ids.projectB, organization_id: ids.orgB, name: 'SEO probe B', domain: 'b.example', normalized_url: 'https://b.example/', verification_method: 'html_meta' }]);
  const scope = { project_id: ids.projectA, organization_id: ids.orgA };
  await asService('gsc_connections', [{ ...scope, id: ids.connA, status: 'active', property_url: 'sc-domain:sec.example', property_type: 'domain',
    permission_level: 'siteOwner', granted_scope: `scope-${SECRET}`, connected_by: users.editor,
    refresh_token_ciphertext: bytea(Buffer.from(`token-${SECRET}`).toString('hex')), refresh_token_nonce: bytea(randomBytes(12).toString('hex')), key_version: 1 }]);
  await asService('gsc_oauth_states', [{ ...scope, user_id: users.editor, state_hash: bytea(digest(SECRET)), code_verifier: VERIFIER,
    redirect_uri: 'http://localhost:3000/app/integrations/google/callback', expires_at: new Date(Date.now() + 600_000).toISOString() }]);
  await asService('gsc_daily_totals', [{ ...scope, search_type: 'web', date: DAY, clicks: 7, impressions: 300, position: 4.2 }]);
  await asService('gsc_fetched_days', ['date', 'query', 'page', 'query_page'].map((set) => ({ ...scope, search_type: 'web', dimension_set: set, date: DAY, rows: 1 })));
  await asService('gsc_dimension_daily', [
    { ...scope, search_type: 'web', dimension: 'page', date: DAY, key: secretUrl('/reset'), key2: null, page_key_hash: bytea(digest('page')),
      clicks: 7, impressions: 300, position: 4.2 },
    { ...scope, search_type: 'web', dimension: 'query', date: DAY, key: 'probe query', key2: null, page_key_hash: null, clicks: 7, impressions: 300, position: 4.2 },
    { ...scope, search_type: 'web', dimension: 'query_page', date: DAY, key: 'probe query', key2: secretUrl('/reset'), page_key_hash: bytea(digest('page')),
      clicks: 7, impressions: 300, position: 4.2 }]);
  await asService('seo_recommendations', [{ ...scope, id: ids.recA, fingerprint: bytea(digest(`rec-${SECRET}`)), type: 'low_ctr', engine_version: 'seo-v1',
    priority: 'medium', priority_basis: 'Probe', subject_kind: 'query_page', subject_query: 'probe query', subject_page: secretUrl('/reset'),
    title: 'Probe recommendation', explanation: 'Probe.', next_action: 'Review.', evidence: { page: secretUrl('/evidence'), clicks: 7 }, sources: ['search_console'],
    period_start: DAY, period_end: DAY }]);
  await asService('gsc_url_inspections', [{ ...scope, page_key: bytea(digest('page')), property_url: 'sc-domain:sec.example',
    page_url: secretUrl('/reset'), verdict: 'PASS', google_canonical: secretUrl('/canonical'), user_canonical: secretUrl('/declared'),
    canonical_match: false, requested_by: `user-${SECRET}` }]);
  await asService('gsc_inspection_usage', [{ ...scope }]);
  await asService('seo_settings', [{ ...scope, thresholds: { min_query_impressions: 40 }, updated_by: `user-${SECRET}` }]);
});

after(async () => {
  // Every SEO row cascades from its project, and projects from their organization.
  await asService(`organizations?id=in.(${ids.orgA},${ids.orgB})`, undefined, 'DELETE');
});

test('stored tokens, OAuth state and raw URLs are never readable by members', async () => {
  const token = member(users.editor);
  for (const path of [
    'gsc_connections?select=refresh_token_ciphertext', 'gsc_connections?select=refresh_token_nonce', 'gsc_connections?select=key_version',
    'gsc_connections?select=granted_scope', 'gsc_connections?select=connected_by', 'gsc_connections?select=*',
    `gsc_connections?select=id&granted_scope=like.*${SECRET}*`, 'gsc_connections?select=id&order=refresh_token_ciphertext',
    'gsc_oauth_states?select=id', 'gsc_oauth_states?select=code_verifier', 'gsc_oauth_states?select=*',
    'gsc_dimension_daily?select=key', 'gsc_dimension_daily?select=key2', `gsc_dimension_daily?select=id&key=like.*${SECRET}*`,
    'seo_recommendations?select=subject_page', 'seo_recommendations?select=evidence', 'seo_recommendations?select=*',
    'projects?select=id,gsc_connections(refresh_token_ciphertext)',
    'gsc_url_inspections?select=page_url', 'gsc_url_inspections?select=google_canonical', 'gsc_url_inspections?select=user_canonical',
    'gsc_url_inspections?select=requested_by', 'gsc_url_inspections?select=*', `gsc_url_inspections?select=id&page_url=like.*${SECRET}*`,
    'gsc_inspection_usage?select=id', 'seo_settings?select=updated_by', 'seo_settings?select=*',
  ]) assertDenied(await request(path, token), path);
});

test('members read the allowlisted, masked columns without the secret', async () => {
  const token = member(users.viewer);
  for (const path of [
    'gsc_connections?select=id,status,property_url,permission_level,last_sync_at', 'gsc_sync_runs?select=id,status,error_code',
    'gsc_daily_totals?select=date,clicks,impressions,position', 'gsc_dimension_daily?select=key_display,key2_display,clicks',
    'seo_recommendations?select=subject_page_display,evidence_display,title', 'gsc_fetched_days?select=date,dimension_set',
    'gsc_url_inspections?select=page_url_display,google_canonical_display,user_canonical_display,verdict,canonical_match',
    'seo_settings?select=thresholds,updated_at', 'seo_recommendations?select=effort,validation,related',
  ]) {
    const reply = await request(path, token);
    assert.equal(reply.status, 200, `${path}: ${reply.text.slice(0, 200)}`);
    clean(reply, path);
  }
  const pages = await request(`gsc_dimension_daily?select=key_display&dimension=eq.page&project_id=eq.${ids.projectA}`, token);
  assert.deepEqual(pages.json, [{ key_display: 'https://sec.example/reset?token=***' }]);
  const inspection = await request(`gsc_url_inspections?select=page_url_display,google_canonical_display&project_id=eq.${ids.projectA}`, token);
  assert.deepEqual(inspection.json, [{ page_url_display: 'https://sec.example/reset?token=***', google_canonical_display: 'https://sec.example/canonical?token=***' }]);
});

test('the SEO read RPCs answer members with masked data', async () => {
  const token = member(users.viewer);
  const project = { p_project_id: ids.projectA };
  for (const [fn, body] of [
    ['seo_status', project], ['seo_performance', { ...project, ...range }], ['seo_rows', { ...project, ...range, p_dimension: 'page' }],
    ['seo_rows', { ...project, ...range, p_dimension: 'query' }], ['seo_query', { ...project, ...range, p_query_hash: digest('probe query') }],
    ['seo_pages', { ...project, ...range }], ['seo_candidates', project], ['seo_saved_keywords_list', { ...project, ...range }],
    ['seo_recommendation_list', project], ['seo_recommendation', { ...project, p_recommendation_id: ids.recA }],
    ['seo_page', { ...project, ...range, p_page_key: digest('page') }],
    ['seo_changes', { ...project, p_search_type: 'web', p_dimension: 'page', p_kind: 'new', p_start: DAY, p_end: DAY,
      p_compare_start: '2026-11-29', p_compare_end: '2026-11-29' }],
  ] as const) {
    const reply = await request(`rpc/${fn}`, token, { body });
    assert.equal(reply.status, 200, `${fn}: ${reply.text.slice(0, 200)}`);
    assert.match(reply.text, /"status": ?"ok"/, fn);
    clean(reply, fn);
  }
  const rows = await request('rpc/seo_rows', token, { body: { ...project, ...range, p_dimension: 'page' } });
  assert.deepEqual((rows.json as { items: { key: string }[] }).items.map((item) => item.key), ['https://sec.example/reset?token=***'],
    'the seeded page is returned, masked');
  const rec = await request('rpc/seo_recommendation', token, { body: { ...project, p_recommendation_id: ids.recA } });
  const recommendation = (rec.json as { recommendation: { subject_page: string; evidence: { page: string } } }).recommendation;
  assert.deepEqual([recommendation.subject_page, recommendation.evidence.page],
    ['https://sec.example/reset?token=***', 'https://sec.example/evidence?token=***'], 'subject page and evidence are masked');
  const status = await request('rpc/seo_status', token, { body: project });
  assert.equal((status.json as { connection: { status: string } }).connection.status, 'active');
  assert.doesNotMatch(status.text, /refresh_token|code_verifier|granted_scope/, 'no token fields in the status');
  const searched = await request('rpc/seo_pages', token, { body: { ...project, ...range, p_filters: { q: SECRET } } });
  assert.equal((searched.json as { total: number }).total, 0, 'searching for the masked secret finds nothing');
});

test('another organization sees nothing: tables filtered by RLS, RPCs answer not_found', async () => {
  const token = member(users.other);
  for (const path of [`gsc_connections?select=id&project_id=eq.${ids.projectA}`, `gsc_daily_totals?select=date&project_id=eq.${ids.projectA}`,
    `seo_recommendations?select=id&project_id=eq.${ids.projectA}`, `gsc_dimension_daily?select=key_display&project_id=eq.${ids.projectA}`]) {
    const reply = await request(path, token);
    assert.deepEqual([reply.status, reply.json], [200, []], path);
  }
  for (const [fn, body] of [
    ['seo_status', { p_project_id: ids.projectA }], ['seo_rows', { p_project_id: ids.projectA, ...range, p_dimension: 'query' }],
    ['seo_recommendation', { p_project_id: ids.projectA, p_recommendation_id: ids.recA }],
    ['seo_recommendation', { p_project_id: ids.projectB, p_recommendation_id: ids.recA }],
    ['seo_page', { p_project_id: ids.projectA, ...range, p_page_key: digest('page') }],
    ['seo_changes', { p_project_id: ids.projectA, p_search_type: 'web', p_dimension: 'query', p_kind: 'new', p_start: DAY, p_end: DAY,
      p_compare_start: '2026-11-29', p_compare_end: '2026-11-29' }],
  ] as const) {
    assert.deepEqual((await request(`rpc/${fn}`, token, { body })).json, { status: 'not_found' }, `${fn} across tenants`);
  }
});

test('anonymous callers read nothing and call no SEO function', async () => {
  assertDenied(await request('gsc_connections?select=id', null), 'anon connections');
  assertDenied(await request('seo_saved_keywords?select=id', null), 'anon saved keywords');
  assertDenied(await request('rpc/seo_status', null, { body: { p_project_id: ids.projectA } }), 'anon status');
  assertDenied(await request('rpc/seo_recommendation_list', null, { body: { p_project_id: ids.projectA } }), 'anon recommendations');
});

test('worker and connection functions are service-only, even for editors of the project', async () => {
  const token = member(users.editor);
  for (const [fn, body] of [
    ['seo_consume_oauth_state', { p_state_hash: bytea(digest(SECRET)), p_user_id: users.editor }],
    ['seo_create_sync_run', { p_project_id: ids.projectA, p_actor: users.editor, p_trigger: 'manual' }],
    ['seo_disconnect', { p_project_id: ids.projectA, p_delete_data: true }],
    ['seo_select_property', { p_project_id: ids.projectA, p_property_url: 'https://evil.example/', p_property_type: 'url_prefix', p_permission_level: 'siteOwner' }],
    ['seo_store_insights', { p_project_id: ids.projectA, p_payload: {} }],
    ['seo_engine_inputs', { p_project_id: ids.projectA, ...range }],
    ['seo_audit_inputs', { p_project_id: ids.projectA }],
    ['seo_save_settings', { p_project_id: ids.projectA, p_thresholds: {}, p_actor: users.editor }],
    ['seo_reserve_inspection', { p_project_id: ids.projectA, p_page_key: bytea(digest('page')), p_force: true }],
    ['seo_store_inspection', { p_project_id: ids.projectA, p_page_key: bytea(digest('page')), p_actor: users.editor, p_result: { page_url: 'https://evil.example/' } }],
    ['seo_inspection_failed', { p_project_id: ids.projectA, p_page_key: bytea(digest('page')), p_code: 'X' }],
  ] as const) assertDenied(await request(`rpc/${fn}`, token, { body }), fn);
  const status = await request('rpc/seo_status', member(users.viewer), { body: { p_project_id: ids.projectA } });
  assert.equal((status.json as { connection: { status: string; property_url: string } }).connection.property_url, 'sc-domain:sec.example',
    'the refused calls changed nothing');
});

test('saved keywords: editors write their own project only, viewers cannot write, and only tags are editable', async () => {
  const editor = member(users.editor);
  const row = { project_id: ids.projectA, organization_id: ids.orgA, keyword: 'probe keyword', source: 'manual', tags: ['probe'] };
  const created = await request('seo_saved_keywords?select=id', editor, { body: row });
  assert.equal(created.status, 201, created.text.slice(0, 200));
  const id = (created.json as { id: string }[])[0].id;
  assertDenied(await request('seo_saved_keywords', member(users.viewer), { body: { ...row, keyword: 'viewer keyword' } }), 'viewer insert');
  assertDenied(await request('seo_saved_keywords', member(users.other), { body: { ...row, keyword: 'other tenant' } }), 'other tenant insert');
  assertDenied(await request('seo_saved_keywords', editor, { body: { ...row, keyword: 'forged author', created_by: users.other } }), 'forged created_by');
  assertDenied(await request(`seo_saved_keywords?id=eq.${id}`, editor, { method: 'PATCH', body: { keyword: 'renamed' } }), 'keyword is not editable');
  const tagged = await request(`seo_saved_keywords?id=eq.${id}&select=tags`, editor, { method: 'PATCH', body: { tags: ['a', 'b'] } });
  assert.deepEqual([tagged.status, tagged.json], [200, [{ tags: ['a', 'b'] }]]);
  const foreignPatch = await request(`seo_saved_keywords?id=eq.${id}&select=id`, member(users.other), { method: 'PATCH', body: { tags: ['x'] } });
  assert.deepEqual(foreignPatch.json, [], 'another tenant updates nothing');
  const viewerDelete = await request(`seo_saved_keywords?id=eq.${id}&select=id`, member(users.viewer), { method: 'DELETE' });
  assert.deepEqual(viewerDelete.json, [], 'a viewer deletes nothing');
  assertDenied(await request('gsc_connections', editor, { body: { project_id: ids.projectA, organization_id: ids.orgA, status: 'authorized', connected_by: users.editor } }),
    'connections are written by the server only');
  assertDenied(await request('seo_recommendations', editor, { body: { project_id: ids.projectA, title: 'x' } }), 'recommendations are server-written');
  const removed = await request(`seo_saved_keywords?id=eq.${id}&select=id`, editor, { method: 'DELETE' });
  assert.deepEqual(removed.json, [{ id }]);
});
