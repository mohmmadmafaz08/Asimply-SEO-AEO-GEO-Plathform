import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

// M4.6.1 security probes over HTTP against the LOCAL Supabase stack (PostgREST with its real JWT validation,
// roles, privileges and RLS). Two synthetic organizations are seeded with synthetic secrets through the local
// service-role key (setup and cleanup only) and removed afterwards. Run: npm run test:security (needs supabase start).
// Refuses any non-local endpoint. The signing secret is read at run time and never printed or written.

type StackEnv = { API_URL: string; DB_URL: string; JWT_SECRET: string; SERVICE_ROLE_KEY: string; PUBLISHABLE_KEY?: string; ANON_KEY: string };
const env = JSON.parse(execSync('supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) as StackEnv;
const LOCAL = /^(http|postgresql):\/\/[^@/]*@?(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/;
if (!LOCAL.test(env.API_URL) || !LOCAL.test(env.DB_URL)) throw new Error('Refusing to run: the Supabase endpoint is not local');
const api = `${env.API_URL}/rest/v1`;
const publicKey = env.PUBLISHABLE_KEY ?? env.ANON_KEY;

const SECRET = `s3cret-${randomUUID().slice(0, 8)}`;
const ids = { orgA: randomUUID(), orgB: randomUUID(), projectA: randomUUID(), projectB: randomUUID(), runA: randomUUID(), pageA: randomUUID(), pageB: randomUUID(), findingA: randomUUID(),
  runA2: randomUUID(), pageA2: randomUUID(), findingA2: randomUUID() };
const users = { a: `sec_user_a_${ids.orgA.slice(0, 8)}`, b: `sec_user_b_${ids.orgB.slice(0, 8)}` };

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function sign(payload: Record<string, unknown>, secret = env.JWT_SECRET, header: Record<string, unknown> = { alg: 'HS256', typ: 'JWT' }): string {
  const body = `${b64(header)}.${b64(payload)}`;
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}
const now = () => Math.floor(Date.now() / 1000);
const member = (sub: string) => sign({ sub, role: 'authenticated', aud: 'authenticated', iat: now(), exp: now() + 600 });
const hex = (text: string) => `\\x${createHash('sha256').update(text).digest('hex')}`;

type Reply = { status: number; text: string; json: unknown };
async function request(path: string, token: string | null, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<Reply> {
  const response = await fetch(`${api}/${path}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers: { apikey: publicKey, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init.headers },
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
const assertDenied = (reply: Reply, label: string) => {
  assert.ok(reply.status === 401 || reply.status === 403, `${label}: expected 401/403, got ${reply.status}`);
  assert.equal(code(reply), '42501', `${label}: permission denied`);
  assert.doesNotMatch(reply.text, new RegExp(SECRET), `${label}: no secret in the error`);
};

before(async () => {
  const secretUrl = (path: string) => `https://sec.example${path}?token=${SECRET}&lang=en#${SECRET}`;
  await asService('organizations', [
    { id: ids.orgA, name: 'Security probe A', company_type: 'SMB', created_by: users.a },
    { id: ids.orgB, name: 'Security probe B', company_type: 'SMB', created_by: users.b }]);
  await asService('organization_members', [
    { organization_id: ids.orgA, user_id: users.a, role: 'viewer' }, { organization_id: ids.orgB, user_id: users.b, role: 'viewer' }]);
  await asService('projects', [
    { id: ids.projectA, organization_id: ids.orgA, name: 'Security probe site A', domain: 'sec.example', normalized_url: 'https://sec.example/', verification_method: 'html_meta', verification_token: `tok-${SECRET}` },
    { id: ids.projectB, organization_id: ids.orgB, name: 'Security probe site B', domain: 'b.example', normalized_url: 'https://b.example/', verification_method: 'html_meta', verification_token: null }]);
  const scope = { project_id: ids.projectA, organization_id: ids.orgA, run_id: ids.runA };
  await asService('analysis_runs', [{ id: ids.runA, project_id: ids.projectA, organization_id: ids.orgA, requested_by: users.a, scope: 'site', page_limit: 10,
    status: 'succeeded', stage: 'completed', finished_at: new Date().toISOString() }]);
  await asService('analysis_pages', [{ ...scope, id: ids.pageA, url: secretUrl('/reset'), normalized_url: secretUrl('/reset'), url_hash: hex(secretUrl('/reset')),
    final_url: secretUrl('/final'), canonical_url: secretUrl('/canon'), canonical_kind: 'other', fetch_status: 'fetched', http_status: 200, word_count: 1,
    depth: 1, source: 'link', redirect_chain: [{ url: secretUrl('/hop'), status: 301 }], head_source: { status: 'collected', http_status: 200 },
    social: { 'og:url': secretUrl('/og') }, hreflang: [{ hreflang: SECRET, href: secretUrl('/de') }], structured_data_types: ['Organization', `T${SECRET}?x`] }]);
  await asService('analysis_pages', [{ ...scope, id: ids.pageB, url: secretUrl('/from'), normalized_url: secretUrl('/from'), url_hash: hex(secretUrl('/from')), fetch_status: 'fetched',
    http_status: 200, word_count: 1, depth: 1, source: 'link' }]);
  await asService('analysis_findings', [{ ...scope, id: ids.findingA, page_id: ids.pageA, rule_id: 'canonical.points_elsewhere', rule_version: 1,
    category: 'canonical', severity: 'low', title: 'Probe finding', description: `See ${secretUrl('/d')}`, recommendation: 'Fix it.',
    evidence: { chain: [{ url: secretUrl('/e') }], [secretUrl('/key')]: 1 } }]);
  await asService('analysis_url_checks', [{ ...scope, url: secretUrl('/check'), url_hash: hex(secretUrl('/check')), final_url: secretUrl('/checked'),
    state: 'done', outcome: 'reachable', requests: 1, observations: [{ requests: [{ url: secretUrl('/obs') }] }] }]);
  await asService('analysis_page_links', [{ ...scope, page_id: ids.pageA, to_url: secretUrl('/to'), to_url_hash: hex(secretUrl('/to')), is_internal: true,
    anchor_text: SECRET }, { ...scope, page_id: ids.pageB, to_url: secretUrl('/reset'), to_url_hash: hex(secretUrl('/reset')), is_internal: true, anchor_text: SECRET }]);
  // M4.8a: a newer run of project A for the comparison probe.
  await asService('analysis_runs', [{ id: ids.runA2, project_id: ids.projectA, organization_id: ids.orgA, requested_by: users.a, scope: 'site', page_limit: 10,
    status: 'succeeded', stage: 'completed', finished_at: new Date().toISOString(), created_at: new Date(Date.now() + 60_000).toISOString() }]);
  const scope2 = { project_id: ids.projectA, organization_id: ids.orgA, run_id: ids.runA2 };
  await asService('analysis_pages', [{ ...scope2, id: ids.pageA2, url: secretUrl('/later'), normalized_url: secretUrl('/later'), url_hash: hex(secretUrl('/later')),
    fetch_status: 'fetched', http_status: 200, word_count: 1, depth: 1, source: 'link' }]);
  await asService('analysis_findings', [{ ...scope2, id: ids.findingA2, page_id: ids.pageA2, rule_id: 'content.thin', rule_version: 1,
    category: 'content', severity: 'low', title: 'Probe later finding', description: `See ${secretUrl('/later-d')}`, recommendation: 'Fix it.', evidence: { url: secretUrl('/later-e') } }]);
  await asService('analysis_crawl_urls', [{ ...scope, url: secretUrl('/frontier'), normalized_url: secretUrl('/frontier'), url_hash: hex(secretUrl('/frontier')),
    source: 'link', depth: 1, lease_key: `lease-${SECRET}` }]);
});

after(async () => {
  // Every analysis row cascades from its organization.
  await asService(`organizations?id=in.(${ids.orgA},${ids.orgB})`, undefined, 'DELETE');
});

test('direct table reads of originals are refused, whatever the shape of the request', async () => {
  const a = member(users.a);
  for (const path of [
    'analysis_pages?select=url', 'analysis_pages?select=*', 'analysis_pages?select=normalized_url', 'analysis_pages?select=final_url',
    'analysis_pages?select=canonical_url', 'analysis_pages?select=redirect_chain', 'analysis_pages?select=social', 'analysis_pages?select=head_source',
    'analysis_pages?select=hreflang', 'analysis_pages?select=structured_data_types', 'analysis_pages?select=id&order=hreflang',
    `analysis_pages?select=id&url=like.*${SECRET}*`, 'analysis_pages?select=id&order=final_url',
    'analysis_runs?select=id,analysis_pages(url)', 'analysis_runs?select=id,analysis_findings(evidence)',
    'analysis_findings?select=description', 'analysis_findings?select=evidence', 'analysis_findings?select=recommendation',
    'analysis_url_checks?select=url', 'analysis_url_checks?select=observations', 'analysis_url_checks?select=lease_key',
    'analysis_page_links?select=to_url', 'analysis_page_links?select=anchor_text', 'analysis_crawl_urls?select=url', 'analysis_crawl_urls?select=lease_key',
    'analysis_crawl_robots?select=origin', 'analysis_crawl_configs?select=run_id', 'analysis_page_images?select=run_id', 'analysis_entity_observations?select=run_id',
    'analysis_page_questions?select=run_id', 'analysis_page_headings?select=run_id', 'analysis_structured_data?select=run_id', 'provider_usage?select=run_id',
    'crawl_budget_reservations?select=run_id', 'projects?select=verification_token', 'projects?select=*',
  ]) assertDenied(await request(path, a), path);
});

test('members read the masked display columns, directly and embedded, without the secret', async () => {
  const a = member(users.a);
  for (const path of [
    'analysis_pages?select=url_display,final_url_display,canonical_url_display,redirect_chain_display,hreflang_display,structured_data_types_display,structured_data_types_unrecognized',
    'analysis_runs?select=id,analysis_pages(url_display)', 'analysis_findings?select=description_display,evidence_display,recommendation_display',
    'analysis_url_checks?select=url_display,final_url_display,observation_count', 'projects?select=id,name,normalized_url',
  ]) {
    const reply = await request(path, a);
    assert.equal(reply.status, 200, `${path}: ${reply.text.slice(0, 200)}`);
    assert.doesNotMatch(reply.text, new RegExp(SECRET), `${path}: masked`);
  }
  const pages = await request(`analysis_pages?select=url_display&id=eq.${ids.pageA}`, a);
  assert.deepEqual(pages.json, [{ url_display: 'https://sec.example/reset?token=***&lang=***' }]);
});

test('the audit RPCs return masked data, and search cannot probe a masked value', async () => {
  const a = member(users.a);
  const base = { p_project_id: ids.projectA, p_run_id: ids.runA };
  for (const [fn, body] of [
    ['audit_run_overview', base], ['audit_findings', base], ['audit_finding', { ...base, p_finding_id: ids.findingA }], ['audit_pages', base],
    ['audit_page', { ...base, p_page_id: ids.pageA }], ['audit_link_targets', base], ['audit_page_inlinks', { ...base, p_page_id: ids.pageA }],
  ] as const) {
    const reply = await request(`rpc/${fn}`, a, { body });
    assert.equal(reply.status, 200, `${fn}: ${reply.text.slice(0, 200)}`);
    assert.match(reply.text, /"status": ?"ok"/, fn);
    assert.doesNotMatch(reply.text, new RegExp(SECRET), `${fn}: masked`);
  }
  const inlinks = await request('rpc/audit_page_inlinks', a, { body: { ...base, p_page_id: ids.pageA } });
  assert.deepEqual((inlinks.json as { total: number; items: { url: string }[] }).items.map((item) => item.url), ['https://sec.example/from?token=***&lang=***']);
  const detail = await request('rpc/audit_page', a, { body: { ...base, p_page_id: ids.pageA } });
  const detailPage = (detail.json as { page: { structured_data_types: string[]; structured_data_types_unrecognized: number } }).page;
  assert.deepEqual([detailPage.structured_data_types, detailPage.structured_data_types_unrecognized], [['Organization'], 1],
    'only allowlisted type names are returned; others are counted');
  const confirmed = await request('rpc/audit_findings', a, { body: { ...base, p_filters: { evidence: ['observed'] } } });
  assert.deepEqual((confirmed.json as { items: { evidence_level: string }[] }).items.map((item) => item.evidence_level), ['observed'],
    'the evidence level is derived and filtered on the server');
  const facets = await request('rpc/audit_finding_facets', a, { body: base });
  assert.deepEqual((facets.json as { by_evidence_level: unknown }).by_evidence_level, { observed: 1 });
  const searched = await request('rpc/audit_findings', a, { body: { ...base, p_filters: { q: SECRET } } });
  assert.equal((searched.json as { total: number }).total, 0, 'searching for the secret finds nothing');
  const pageSearch = await request('rpc/audit_pages', a, { body: { ...base, p_filters: { q: `token=${SECRET}` } } });
  assert.equal((pageSearch.json as { total: number }).total, 0);
  const forged = await request('rpc/audit_findings', a, { body: { ...base, p_cursor: b64({ v: 1, t: 'findings', b: 'x', a: ids.findingA }) } });
  assert.equal(forged.status, 400, 'a forged cursor is refused');
  assert.match(forged.text, /INVALID_CURSOR/);
});

test('another organization sees nothing: tables filtered by RLS, RPCs answer not_found', async () => {
  const b = member(users.b);
  const rows = await request(`analysis_pages?select=url_display&run_id=eq.${ids.runA}`, b);
  assert.deepEqual([rows.status, rows.json], [200, []]);
  const reply = await request('rpc/audit_findings', b, { body: { p_project_id: ids.projectA, p_run_id: ids.runA } });
  assert.deepEqual(reply.json, { status: 'not_found' });
  const wrongProject = await request('rpc/audit_findings', b, { body: { p_project_id: ids.projectB, p_run_id: ids.runA } });
  assert.deepEqual(wrongProject.json, { status: 'not_found' }, 'own project id with another tenant\'s run');
  const inlinks = await request('rpc/audit_page_inlinks', b, { body: { p_project_id: ids.projectA, p_run_id: ids.runA, p_page_id: ids.pageA } });
  assert.deepEqual(inlinks.json, { status: 'not_found' });
  const facets = await request('rpc/audit_finding_facets', b, { body: { p_project_id: ids.projectA, p_run_id: ids.runA, p_filters: { evidence: ['observed'] } } });
  assert.deepEqual(facets.json, { status: 'not_found' }, 'level facets of another tenant');
});

test('one link target (M4.7e) is masked for members, not_found for another tenant and refused to anonymous callers', async () => {
  const base = { p_project_id: ids.projectA, p_run_id: ids.runA };
  const list = await request('rpc/audit_link_targets', member(users.a), { body: base });
  const checkId = (list.json as { items: { id: number }[] }).items[0]?.id;
  assert.ok(Number.isSafeInteger(checkId), 'the probe run has a checked target');
  const own = await request('rpc/audit_link_target', member(users.a), { body: { ...base, p_check_id: checkId } });
  assert.equal(own.status, 200, own.text.slice(0, 200));
  const target = (own.json as { target: Record<string, unknown> }).target;
  assert.deepEqual([target.url, target.final_url], ['https://sec.example/check?token=***&lang=***', 'https://sec.example/checked?token=***&lang=***']);
  assert.doesNotMatch(own.text, new RegExp(SECRET), 'no original address or observation evidence');
  const other = await request('rpc/audit_link_target', member(users.b), { body: { ...base, p_check_id: checkId } });
  assert.deepEqual(other.json, { status: 'not_found' });
  const wrongProject = await request('rpc/audit_link_target', member(users.b), { body: { ...base, p_project_id: ids.projectB, p_check_id: checkId } });
  assert.deepEqual(wrongProject.json, { status: 'not_found' }, 'own project id with another tenant\'s run');
  assertDenied(await request('rpc/audit_link_target', null, { body: { ...base, p_check_id: checkId } }), 'anon link target');
});

test('M4.8a comparison over PostgREST: masked, searchable only by display values, tenant-bound, refused to anonymous callers', async () => {
  const body = { p_project_id: ids.projectA, p_base_run_id: ids.runA, p_run_id: ids.runA2 };
  const own = await request('rpc/audit_compare', member(users.a), { body });
  assert.equal(own.status, 200, own.text.slice(0, 200));
  assert.match(own.text, /"status": ?"ok"/);
  assert.doesNotMatch(own.text, new RegExp(SECRET), 'no original address, evidence or description');
  const items = (own.json as { items: { fingerprint: string; page_url: string | null; base_page_id: string | null; page_id: string | null }[] }).items;
  assert.ok(items.some((item) => item.page_url === 'https://sec.example/later?token=***&lang=***'), 'masked page URL');
  assert.ok(items.some((item) => item.page_id === ids.pageA2) && items.some((item) => item.base_page_id === ids.pageA), 'page ids per run');
  const sorted = await request('rpc/audit_compare', member(users.a), { body: { ...body, p_sort: 'title', p_filters: { source: 'website' } } });
  assert.equal(sorted.status, 200, `PostgREST resolves the call with p_sort: ${sorted.text.slice(0, 200)}`);
  const searched = await request('rpc/audit_compare', member(users.a), { body: { ...body, p_filters: { q: SECRET } } });
  assert.equal((searched.json as { total: number }).total, 0, 'searching for the secret finds nothing');
  const one = await request('rpc/audit_compare', member(users.a), { body: { ...body, p_filters: { fingerprint: [items[0].fingerprint] } } });
  assert.equal((one.json as { total: number }).total, 1, 'one compared finding by fingerprint');
  const badFingerprint = await request('rpc/audit_compare', member(users.a), { body: { ...body, p_filters: { fingerprint: ['<script>'] } } });
  assert.equal(badFingerprint.status, 400);
  assert.match(badFingerprint.text, /INVALID_FILTER/);
  const badSort = await request('rpc/audit_compare', member(users.a), { body: { ...body, p_sort: 'newest' } });
  assert.equal(badSort.status, 400);
  assert.match(badSort.text, /INVALID_SORT/);
  assert.deepEqual((await request('rpc/audit_compare', member(users.b), { body })).json, { status: 'not_found' }, 'another tenant');
  assert.deepEqual((await request('rpc/audit_compare', member(users.b), { body: { ...body, p_project_id: ids.projectB } })).json,
    { status: 'not_found' }, 'own project id with another tenant\'s runs');
  assertDenied(await request('rpc/audit_compare', null, { body }), 'anon comparison');
  const history = await request('rpc/audit_history', member(users.a), { body: { p_project_id: ids.projectA } });
  assert.equal(history.status, 200);
  assert.doesNotMatch(history.text, new RegExp(SECRET), 'history is masked');
  assertDenied(await request('rpc/audit_history', null, { body: { p_project_id: ids.projectA } }), 'anon history');
});

test('anonymous callers can read nothing and call no audit function', async () => {
  assertDenied(await request('analysis_pages?select=url_display', null), 'anon table');
  assertDenied(await request('analysis_runs?select=id', null), 'anon runs');
  assertDenied(await request('rpc/audit_findings', null, { body: { p_project_id: ids.projectA, p_run_id: ids.runA } }), 'anon rpc');
  assertDenied(await request('rpc/audit_page_inlinks', null, { body: { p_project_id: ids.projectA, p_run_id: ids.runA, p_page_id: ids.pageA } }), 'anon inlinks');
});

test('forged, tampered and expired tokens are rejected before any query', async () => {
  const valid = member(users.a);
  const [header, , signature] = valid.split('.');
  const tampered = `${header}.${b64({ sub: users.a, role: 'service_role', aud: 'authenticated', iat: now(), exp: now() + 600 })}.${signature}`;
  const wrongKey = sign({ sub: users.a, role: 'service_role', aud: 'authenticated', exp: now() + 600 }, `not-the-secret-${randomUUID()}`);
  const expired = sign({ sub: users.a, role: 'authenticated', aud: 'authenticated', iat: now() - 7200, exp: now() - 3600 });
  const unsigned = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: users.a, role: 'service_role', exp: now() + 600 })}.`;
  for (const [label, token] of [['tampered payload (role elevated)', tampered], ['wrong signing key', wrongKey], ['expired', expired], ['alg none', unsigned]]) {
    const reply = await request('analysis_runs?select=id', token);
    assert.equal(reply.status, 401, `${label}: ${reply.status} ${reply.text.slice(0, 120)}`);
    assert.doesNotMatch(reply.text, new RegExp(SECRET));
  }
});

test('members cannot reach internal schemas, internal helpers or worker functions', async () => {
  const a = member(users.a);
  const profile = await request('rpc/mask_url', a, { body: { p_value: 'x' }, headers: { 'Content-Profile': 'audit_internal' } });
  assert.equal(profile.status, 406, 'audit_internal is not an exposed schema');
  const readProfile = await request('rule_evidence?select=rule_id', a, { headers: { 'Accept-Profile': 'audit_internal' } });
  assert.equal(readProfile.status, 406);
  const levels = await request('rule_levels?select=rule_id', a, { headers: { 'Accept-Profile': 'audit_internal' } });
  assert.equal(levels.status, 406, 'the level table is not exposed either');
  assert.equal((await request('rule_levels?select=rule_id', a)).status, 404);
  assert.equal((await request('rpc/mask_url', a, { body: { p_value: 'x' } })).status, 404, 'internal helpers are not in the public API');
  for (const [fn, body] of [
    ['save_site_findings', { p_run_id: ids.runA, p_findings: [], p_coverage: {}, p_totals: {} }],
    ['record_rule_manifest', { p_run_id: ids.runA, p_manifest: {} }],
    ['site_rule_input', { p_run_id: ids.runA }],
  ] as const) {
    const reply = await request(`rpc/${fn}`, a, { body });
    assert.ok(reply.status === 401 || reply.status === 403 || reply.status === 404, `${fn}: ${reply.status}`);
    assert.doesNotMatch(reply.text, new RegExp(SECRET));
  }
  const write = await request('analysis_findings', a, { body: { run_id: ids.runA, title: 'x' } });
  assertDenied(write, 'writing findings');
});

test('a member cannot switch to another database role', async () => {
  const a = member(users.a);
  // pg_catalog functions are not part of the API; set_config / set_role are unreachable.
  for (const role of ['service_role', 'postgres', 'supabase_admin']) {
    const reply = await request('rpc/set_config', a, { body: { setting_name: 'role', new_value: role, is_local: false } });
    assert.equal(reply.status, 404, `set_config role=${role}: ${reply.status}`);
  }
  // Headers cannot choose a role: the role comes only from the verified token.
  const viaHeaders = await request('analysis_pages?select=url', a, { headers: { Role: 'service_role', 'X-Postgres-Role': 'service_role', Prefer: 'tx=commit' } });
  assertDenied(viaHeaders, 'role headers');
  // A correctly signed token naming a role the member is not allowed to obtain still needs the signing secret (held
  // server-side only); a token naming an unknown role is refused by the database.
  const unknownRole = await request('analysis_runs?select=id', sign({ sub: users.a, role: 'no_such_role', aud: 'authenticated', exp: now() + 600 }));
  assert.ok(unknownRole.status >= 400, `unknown role: ${unknownRole.status}`);
});
