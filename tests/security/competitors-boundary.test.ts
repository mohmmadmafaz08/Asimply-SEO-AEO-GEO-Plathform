import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

// M9 security probes over HTTP against the LOCAL Supabase stack: competitors, readings, changes, comparisons and
// decisions (per project), and the M9 service-role functions. Two synthetic organizations are seeded through the local
// service-role key (setup and cleanup only). No website is read. Refuses any non-local endpoint.

type StackEnv = { API_URL: string; DB_URL: string; JWT_SECRET: string; SERVICE_ROLE_KEY: string; PUBLISHABLE_KEY?: string; ANON_KEY: string };
const env = JSON.parse(execSync('supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) as StackEnv;
const LOCAL = /^(http|postgresql):\/\/[^@/]*@?(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/;
if (!LOCAL.test(env.API_URL) || !LOCAL.test(env.DB_URL)) throw new Error('Refusing to run: the Supabase endpoint is not local');
const api = `${env.API_URL}/rest/v1`;
const publicKey = env.PUBLISHABLE_KEY ?? env.ANON_KEY;

const SECRET = `cmpsecret${randomUUID().slice(0, 8)}`;
const ids = { orgA: randomUUID(), orgB: randomUUID(), projectA: randomUUID(), projectB: randomUUID() };
const users = { owner: `cmp_owner_${ids.orgA.slice(0, 8)}`, editor: `cmp_editor_${ids.orgA.slice(0, 8)}`, viewer: `cmp_viewer_${ids.orgA.slice(0, 8)}`,
  other: `cmp_other_${ids.orgB.slice(0, 8)}` };
let competitorA = '';

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function sign(payload: Record<string, unknown>): string {
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}`;
  return `${body}.${createHmac('sha256', env.JWT_SECRET).update(body).digest('base64url')}`;
}
const now = () => Math.floor(Date.now() / 1000);
const member = (sub: string) => sign({ sub, role: 'authenticated', aud: 'authenticated', iat: now(), exp: now() + 600 });

type Reply = { status: number; text: string; json: unknown };
async function send(path: string, key: string, token: string | null, body?: unknown, method?: string): Promise<Reply> {
  const response = await fetch(`${api}/${path}`, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: { apikey: key, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json: unknown = null;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: response.status, text, json };
}
const request = (path: string, token: string | null, body?: unknown, method?: string) => send(path, publicKey, token, body, method);
const service = (path: string, body?: unknown, method?: string) => send(path, env.SERVICE_ROLE_KEY, env.SERVICE_ROLE_KEY, body, method);
async function fixture(path: string, body?: unknown, method?: string): Promise<unknown> {
  const reply = await service(path, body, method);
  if (reply.status >= 300) throw new Error(`fixture ${path}: ${reply.status} ${reply.text}`);
  return reply.json;
}
const code = (reply: Reply) => (reply.json as { code?: string } | null)?.code ?? null;

const assertDenied = (reply: Reply, label: string) => {
  assert.ok([401, 403, 404].includes(reply.status), `${label}: expected a refusal, got ${reply.status} ${reply.text.slice(0, 160)}`);
  if (reply.status !== 404) assert.equal(code(reply), '42501', `${label}: permission denied`);
  assert.doesNotMatch(reply.text, new RegExp(SECRET), `${label}: no secret`);
};

const add = (project: string, domain: string, actor: string) => service('rpc/competitor_add', { p_project_id: project, p_actor: actor,
  p_competitor: { domain, host: domain, name: null, relevance: 'high', note: null, source: 'manual' } });

before(async () => {
  await fixture('organizations', [{ id: ids.orgA, name: 'Competitor probe A', company_type: 'SMB', created_by: users.owner },
    { id: ids.orgB, name: 'Competitor probe B', company_type: 'SMB', created_by: users.other }]);
  await fixture('organization_members', [
    { organization_id: ids.orgA, user_id: users.owner, role: 'owner' }, { organization_id: ids.orgA, user_id: users.editor, role: 'editor' },
    { organization_id: ids.orgA, user_id: users.viewer, role: 'viewer' }, { organization_id: ids.orgB, user_id: users.other, role: 'owner' }]);
  await fixture('projects', [['projectA', 'orgA', 'cmp-a.example'], ['projectB', 'orgB', 'cmp-b.example']].map(([project, org, domain]) => ({
    id: ids[project as 'projectA'], organization_id: ids[org as 'orgA'], name: domain, domain, normalized_url: `https://${domain}/`, verification_method: 'html_meta',
    verification_status: 'verified', verified_at: new Date().toISOString() })));
  for (const [project, actor] of [[ids.projectA, users.owner], [ids.projectB, users.other]]) {
    const added = await add(project, 'cmp-rival.example', actor);
    if (added.status >= 300) throw new Error(`fixture competitor: ${added.text}`);
    if (project === ids.projectA) competitorA = (added.json as { id: string }).id;
  }
  const generation = await fixture('rpc/seo_monitoring_begin', { p_project_id: ids.projectA });
  const quote = { competitor_id: competitorA, domain: 'cmp-rival.example', text: 'Probe', where: 'Title', url: `https://cmp-rival.example/?token=${SECRET}` };
  await fixture('rpc/competitor_report_store', { p_project_id: ids.projectA, p_generation: generation, p_run_id: null,
    p_report: { engine_version: 'compete-v2', generated_at: new Date().toISOString(), topics: [{ key: 'x', own: { quotes: [quote] } }] },
    p_opportunities: [{ key: 'probe-item', title: 'Probe', priority: 'high', evidence: [quote] }] });
});

after(async () => {
  // Every competitor table cascades from the projects, and projects from their organization.
  await fixture(`organizations?id=in.(${ids.orgA},${ids.orgB})`, undefined, 'DELETE');
});

test('no browser role, not even an owner, can call the M9 writers, worker functions, engine inputs or AI evidence', async () => {
  const p = { p_project_id: ids.projectA };
  for (const token of [member(users.owner), null]) {
    for (const [fn, body] of [
      ['competitor_add', { ...p, p_competitor: { domain: 'x.example', host: 'x.example' }, p_actor: users.owner }],
      ['competitor_update', { ...p, p_id: competitorA, p_changes: {}, p_actor: users.owner }],
      ['competitor_remove', { ...p, p_id: competitorA, p_actor: users.owner }],
      ['competitor_settings_save', { ...p, p_frequency: 'weekly', p_actor: users.owner }],
      ['competitor_run_create', { ...p, p_trigger: 'manual', p_refresh: false, p_actor: users.owner }],
      ['competitor_run_start', { p_run_id: randomUUID() }],
      ['competitor_previous_snapshot', { p_run_id: randomUUID(), p_competitor_id: competitorA }],
      ['competitor_snapshot_store', { p_run_id: randomUUID(), p_competitor_id: competitorA, p_snapshot: {}, p_comparison: {}, p_changes: [] }],
      ['competitor_run_finish', { p_run_id: randomUUID(), p_reused: 0, p_error: null }],
      ['competitor_fail_stale_runs', { p_minutes: 30 }],
      ['competitor_due', { p_limit: 5 }],
      ['competitor_inputs', p],
      ['competitor_report_store', { ...p, p_generation: 1, p_run_id: null, p_report: {}, p_opportunities: [] }],
      ['competitor_opportunity_save', { ...p, p_key: 'probe-item', p_status: 'dismissed', p_action: null, p_note: null, p_actor: users.owner }],
      ['competitor_opportunity_task_created', { ...p, p_key: 'probe-item', p_task_id: randomUUID(), p_actor: users.owner }],
      ['competitor_changes_review', { ...p, p_ids: null, p_reviewed: true, p_actor: users.owner }],
      ['competitor_ai_evidence', p],
    ] as const) assertDenied(await request(`rpc/${fn}`, token, body), `${token ? 'owner' : 'anon'} rpc/${fn}`);
  }
  for (const [path, body, method] of [
    ['competitors', { project_id: ids.projectA, organization_id: ids.orgA, domain: 'y.example', host: 'y.example', source: 'manual' }, 'POST'],
    [`competitors?id=eq.${competitorA}`, { name: 'Changed' }, 'PATCH'],
    [`competitors?id=eq.${competitorA}`, undefined, 'DELETE'],
    [`competitor_opportunities?project_id=eq.${ids.projectA}`, { status: 'dismissed' }, 'PATCH'],
    [`competitor_changes?project_id=eq.${ids.projectA}`, { status: 'reviewed' }, 'PATCH'],
    [`competitor_reports?project_id=eq.${ids.projectA}`, { engine_version: 'x' }, 'PATCH'],
  ] as const) assertDenied(await request(path, member(users.owner), body, method), `owner ${method} ${path.split('?')[0]}`);
});

test('members read masked results; raw readings, raw results and actors stay with the service role', async () => {
  for (const token of [member(users.owner), member(users.viewer), null]) {
    for (const path of ['competitor_snapshots?select=snapshot', 'competitor_changes?select=change', 'competitor_reports?select=result', 'competitor_opportunities?select=item',
      'competitors?select=created_by', 'competitor_runs?select=requested_by', 'competitor_reports?select=*']) {
      assertDenied(await request(path, token), `${token ? 'member' : 'anon'} ${path}`);
    }
  }
  assertDenied(await request('rpc/competitor_report', null, { p_project_id: ids.projectA }), 'anon rpc/competitor_report');
  const reply = await request('rpc/competitor_report', member(users.viewer), { p_project_id: ids.projectA });
  assert.equal(reply.status, 200, reply.text);
  assert.equal((reply.json as { opportunities: unknown[] }).opportunities.length, 1);
  assert.match(reply.text, /token=\*\*\*/, 'addresses are masked in the comparison and the opportunities');
  assert.doesNotMatch(reply.text, new RegExp(SECRET));
});

test('another organization sees nothing of this project, even when it lists the same competitor', async () => {
  const other = member(users.other);
  for (const [fn, body] of [['competitor_overview', {}], ['competitor_report', {}], ['competitor_site', { p_competitor_id: competitorA }], ['competitor_change_list', {}],
    ['competitor_context', { p_start: '2026-01-01', p_end: '2026-12-31' }]] as const) {
    const reply = await request(`rpc/${fn}`, other, { p_project_id: ids.projectA, ...body });
    assert.equal(reply.status, 200, `${fn}: ${reply.text}`);
    assert.deepEqual(reply.json, { status: 'not_found' }, `${fn}: another tenant's project is not found`);
  }
  const crossed = await request('rpc/competitor_site', other, { p_project_id: ids.projectB, p_competitor_id: competitorA });
  assert.deepEqual(crossed.json, { status: 'not_found' }, "another project's competitor id is not accepted");
  for (const table of ['competitors', 'competitor_reports', 'competitor_opportunities']) {
    const listed = await request(`${table}?select=project_id&project_id=eq.${ids.projectA}`, other);
    assert.deepEqual([listed.status, listed.json], [200, []], `RLS hides ${table}`);
  }
});

test('the database refuses viewers, other tenants, the own website and duplicates, whatever the caller checked', async () => {
  assert.equal(code(await add(ids.projectA, 'z.example', users.viewer)), 'MS001', 'a viewer is refused');
  assert.equal(code(await add(ids.projectA, 'z.example', users.other)), 'MS001', 'another tenant is refused');
  assert.equal(code(await add(ids.projectA, 'shop.cmp-a.example', users.editor)), 'CP003', 'the own website is refused');
  assert.equal(code(await add(ids.projectA, 'cmp-rival.example', users.editor)), 'CP002', 'a duplicate is refused');
  const verified = await fixture('projects?select=id&domain=eq.cmp-rival.example', undefined, 'GET');
  assert.deepEqual(verified, [], 'listing a competitor creates no project and no verification');
});

test('simultaneous additions stop at five competitors', async () => {
  const replies = await Promise.all(Array.from({ length: 10 }, (_, n) => add(ids.projectB, `cmp-many-${n}.example`, users.other)));
  assert.equal(replies.filter((reply) => reply.status === 200).length, 4, 'four more next to the first one');
  assert.ok(replies.filter((reply) => reply.status !== 200).every((reply) => code(reply) === 'CP001'));
});

test('simultaneous analysis requests: exactly one run is created', async () => {
  const replies = await Promise.all(Array.from({ length: 10 }, () => service('rpc/competitor_run_create',
    { p_project_id: ids.projectB, p_trigger: 'manual', p_refresh: false, p_actor: users.other })));
  assert.ok(replies.every((reply) => reply.status === 200), JSON.stringify(replies));
  assert.equal(replies.filter((reply) => (reply.json as { created: boolean }).created).length, 1, 'one run among ten requests');
  assert.equal(new Set(replies.map((reply) => (reply.json as { id: string }).id)).size, 1, 'every caller gets the same run');
});

test('the competitors Edge Function refuses requests without a valid Clerk token', async (t) => {
  const call = (token: string | null) => fetch(`${env.API_URL}/functions/v1/competitors`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: publicKey, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ action: 'analyze', projectId: ids.projectA }) });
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
