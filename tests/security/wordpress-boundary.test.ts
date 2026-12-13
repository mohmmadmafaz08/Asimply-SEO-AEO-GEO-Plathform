import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

// M6 security probes over HTTP against the LOCAL Supabase stack: the WordPress connection, execution and write-ledger
// tables and the action-engine functions. Two synthetic organizations are seeded through the local service-role key
// (setup and cleanup only), with a marker secret in the stored Application Password ciphertext and username. Even an
// OWNER must not reach any of it through PostgREST: browsers go through the wordpress Edge Function only. Refuses any
// non-local endpoint. The signing secret is read at run time and never printed or written.

type StackEnv = { API_URL: string; DB_URL: string; JWT_SECRET: string; SERVICE_ROLE_KEY: string; PUBLISHABLE_KEY?: string; ANON_KEY: string };
const env = JSON.parse(execSync('supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) as StackEnv;
const LOCAL = /^(http|postgresql):\/\/[^@/]*@?(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/;
if (!LOCAL.test(env.API_URL) || !LOCAL.test(env.DB_URL)) throw new Error('Refusing to run: the Supabase endpoint is not local');
const api = `${env.API_URL}/rest/v1`;
const publicKey = env.PUBLISHABLE_KEY ?? env.ANON_KEY;

const SECRET = `wpsecret${randomUUID().slice(0, 8)}`;
const ids = { orgA: randomUUID(), orgB: randomUUID(), projectA: randomUUID(), projectB: randomUUID(), connA: randomUUID() };
const users = { owner: `wp_owner_${ids.orgA.slice(0, 8)}`, viewer: `wp_viewer_${ids.orgA.slice(0, 8)}`, other: `wp_other_${ids.orgB.slice(0, 8)}` };
let taskId = '';

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function sign(payload: Record<string, unknown>): string {
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}`;
  return `${body}.${createHmac('sha256', env.JWT_SECRET).update(body).digest('base64url')}`;
}
const now = () => Math.floor(Date.now() / 1000);
const member = (sub: string) => sign({ sub, role: 'authenticated', aud: 'authenticated', iat: now(), exp: now() + 600 });
const hex = (text: string) => `\\x${Buffer.from(text).toString('hex')}`;

type Reply = { status: number; text: string; json: unknown };
async function request(path: string, token: string | null, body?: unknown): Promise<Reply> {
  const response = await fetch(`${api}/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { apikey: publicKey, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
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
  assert.ok(reply.status === 401 || reply.status === 403 || reply.status === 404, `${label}: expected a refusal, got ${reply.status} ${reply.text.slice(0, 160)}`);
  if (reply.status !== 404) assert.equal((reply.json as { code?: string } | null)?.code, '42501', `${label}: permission denied`);
  assert.doesNotMatch(reply.text, new RegExp(SECRET), `${label}: no secret`);
  assert.doesNotMatch(reply.text, new RegExp(Buffer.from(SECRET).toString('hex')), `${label}: no secret bytes`);
};

before(async () => {
  await asService('organizations', [
    { id: ids.orgA, name: 'WP probe A', company_type: 'SMB', created_by: users.owner },
    { id: ids.orgB, name: 'WP probe B', company_type: 'SMB', created_by: users.other }]);
  await asService('organization_members', [
    { organization_id: ids.orgA, user_id: users.owner, role: 'owner' }, { organization_id: ids.orgA, user_id: users.viewer, role: 'viewer' },
    { organization_id: ids.orgB, user_id: users.other, role: 'owner' }]);
  await asService('projects', [
    { id: ids.projectA, organization_id: ids.orgA, name: 'WP probe A', domain: 'wp-sec.example', normalized_url: 'https://wp-sec.example/', verification_method: 'html_meta' },
    { id: ids.projectB, organization_id: ids.orgB, name: 'WP probe B', domain: 'wp-b.example', normalized_url: 'https://wp-b.example/', verification_method: 'html_meta' }]);
  await asService('rpc/wp_connection_save', { p_project_id: ids.projectA, p_connection_id: ids.connA, p_actor: users.owner,
    p_payload: { site_url: 'https://wp-sec.example/', username: `user-${SECRET}`, seo_plugin: 'yoast', seo_plugin_version: '25.3', seo_plugin_supported: true },
    p_secret_ciphertext: hex(`ciphertext-${SECRET}`), p_secret_nonce: `\\x${randomBytes(12).toString('hex')}`, p_key_version: 1 });
  const created = await asService('rpc/seo_task_create', { p_project_id: ids.projectA, p_actor: users.owner, p_task: { source: 'manual', title: 'Probe',
    action: 'Probe', priority: 'low', action_type: 'set_meta_description', page_key: createHash('sha256').update('probe').digest('hex'),
    target_url: `https://wp-sec.example/private?token=${SECRET}`, draft_value: `Draft ${SECRET}` } }) as { id: string };
  taskId = created.id;
});

after(async () => {
  // Connections, tasks, executions, ledger rows and events cascade from the projects, and projects from their organization.
  await asService(`organizations?id=in.(${ids.orgA},${ids.orgB})`, undefined, 'DELETE');
});

test('no browser role, not even an owner, can read WordPress credentials, executions or the write ledger', async () => {
  for (const token of [member(users.owner), member(users.viewer), member(users.other), null]) {
    for (const path of [
      'wp_connections?select=*', 'wp_connections?select=secret_ciphertext', 'wp_connections?select=username', 'wp_connections?select=id,status',
      `wp_connections?select=id&username=like.*${SECRET}*`, 'seo_task_executions?select=*', 'seo_task_executions?select=target_url',
      'seo_task_executions?select=proposed_value', 'wp_write_operations?select=*', 'seo_tasks?select=id', 'seo_task_events?select=details',
      'projects?select=id,wp_connections(secret_ciphertext)', 'organization_usage_limits?select=max_wp_writes_per_site_day',
    ]) assertDenied(await request(path, token), `${token ? 'member' : 'anon'} ${path}`);
  }
});

test('no browser role can call the action-engine functions directly', async () => {
  const opKey = `apply:${taskId}:r1:1`;
  for (const token of [member(users.owner), null]) {
    for (const [fn, body] of [
      ['wp_claim_write', { p_operation_key: opKey }], ['wp_finish_write', { p_operation_key: opKey, p_outcome: 'applied', p_details: {} }],
      ['seo_action_propose', { p_task_id: taskId, p_project_id: ids.projectA, p_actor: users.owner, p_proposal: {} }],
      ['seo_action_approve', { p_task_id: taskId, p_project_id: ids.projectA, p_revision: 1, p_actor: users.owner }],
      ['seo_action_begin', { p_task_id: taskId, p_project_id: ids.projectA, p_operation: 'apply', p_revision: 1, p_actor: users.owner }],
      ['seo_action_verify_result', { p_task_id: taskId, p_project_id: ids.projectA, p_result: 'matched', p_details: {}, p_next_check_at: null, p_actor: 'asimply' }],
      ['wp_connection_save', { p_project_id: ids.projectB, p_connection_id: randomUUID(), p_actor: users.other, p_payload: {}, p_secret_ciphertext: '\\x00',
        p_secret_nonce: '\\x00', p_key_version: 1 }],
      ['wp_connection_disconnect', { p_project_id: ids.projectA, p_actor: users.owner }],
      ['wp_connection_require_reauth', { p_project_id: ids.projectA, p_code: 'WP_AUTH' }],
      ['wp_limits', { p_project_id: ids.projectA }],
      ['seo_task_create', { p_project_id: ids.projectA, p_actor: users.owner, p_task: { source: 'manual', title: 't', action: 'a', priority: 'low' } }],
    ] as const) assertDenied(await request(`rpc/${fn}`, token, body), `${token ? 'owner' : 'anon'} rpc/${fn}`);
  }
  const still = await asService(`wp_connections?select=status&project_id=eq.${ids.projectA}`, undefined, 'GET') as { status: string }[];
  assert.deepEqual(still, [{ status: 'active' }], 'the refused calls changed nothing');
});

test('the wordpress Edge Function refuses requests without a valid Clerk token', async (t) => {
  let reply: Response;
  try {
    reply = await fetch(`${env.API_URL}/functions/v1/wordpress`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: publicKey },
      body: JSON.stringify({ action: 'status', projectId: ids.projectA }) });
  } catch {
    t.skip('Edge Functions are not being served (npm run dev:backend)');
    return;
  }
  if (reply.status === 503 && !(await reply.clone().text()).includes('CLERK')) {
    t.skip('Edge Functions are not being served (npm run dev:backend)');
    return;
  }
  assert.equal(reply.status, 401);
  const forged = await fetch(`${env.API_URL}/functions/v1/wordpress`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: publicKey,
    Authorization: `Bearer ${member(users.owner)}` }, body: JSON.stringify({ action: 'status', projectId: ids.projectA }) });
  assert.equal(forged.status, 401, 'a Supabase-signed token is not a Clerk token');
  assert.doesNotMatch(await forged.text(), new RegExp(SECRET));
});
