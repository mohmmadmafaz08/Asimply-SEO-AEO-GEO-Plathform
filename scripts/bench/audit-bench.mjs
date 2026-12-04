#!/usr/bin/env node
// M4.6 benchmark of the audit RPCs on the LOCAL stack, through PostgREST like the browser (row-level security
// applies: each request carries a locally signed token for a bench user). Seed first with audit-seed.sql.
//
//   node scripts/bench/audit-bench.mjs [iterations=20] [out.json]
//
// Reports p50 / p95 latency and response bytes per query, a concurrency round (10 users x 5 dashboard requests
// at once, three tenants), and an isolation check. Never use against a hosted project: the script refuses any
// API URL that is not on localhost.
import { createHmac } from 'node:crypto';
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

const iterations = Number(process.argv[2] ?? 20);
const outFile = process.argv[3];
const env = JSON.parse(execSync('supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const api = env.API_URL;
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(api)) throw new Error(`Refusing non-local API URL: ${api}`);

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
function token(sub) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 3600 })}`;
  return `${body}.${createHmac('sha256', env.JWT_SECRET).update(body).digest('base64url')}`;
}
const tokens = { 1: token('bench_user_1'), 2: token('bench_user_2'), 3: token('bench_user_3') };

async function call(user, path, body) {
  const started = performance.now();
  const response = await fetch(`${api}/rest/v1/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { apikey: env.PUBLISHABLE_KEY ?? env.ANON_KEY, Authorization: `Bearer ${tokens[user]}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const ms = performance.now() - started;
  if (!response.ok) throw new Error(`${path} ${response.status}: ${text.slice(0, 300)}`);
  return { ms, bytes: Buffer.byteLength(text), json: JSON.parse(text) };
}
const rpc = (user, name, body) => call(user, `rpc/${name}`, body);
const quantile = (values, q) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
};

// Fixture ids, read through the API as the bench users.
async function fixtures(user) {
  const project = (await call(user, `projects?select=id&name=eq.${encodeURIComponent(`Bench site ${user}`)}`)).json[0].id;
  const history = (await rpc(user, 'audit_history', { p_project_id: project, p_filters: { scope: ['site'] }, p_limit: 10 })).json.items;
  const runs = Object.fromEntries(history.map((run) => [`${run.pages_total}${run === history.find((r) => r.pages_total === run.pages_total) ? '' : 'old'}`, run.id]));
  return { project, runs };
}

const { project, runs } = await fixtures(1);
const other = await fixtures(2);
const run300 = runs['300'];
const scope = (run) => ({ p_project_id: project, p_run_id: run });

async function scenarios(run, label) {
  const base = scope(run);
  const first = (await rpc(1, 'audit_findings', base)).json;
  const pages = (await rpc(1, 'audit_pages', { ...base, p_sort: 'findings', p_limit: 100 })).json;
  const page = pages.items[0];
  // The site finding listing the most pages (walks every page of site findings).
  let wide = { affected_pages: -1 };
  for (let cursor = null, more = true; more;) {
    const batch = (await rpc(1, 'audit_findings', { ...base, p_filters: { scope: 'site' }, p_limit: 100, p_cursor: cursor })).json;
    wide = batch.items.reduce((best, item) => (item.affected_pages > best.affected_pages ? item : best), wide);
    cursor = batch.next_cursor;
    more = cursor !== null;
  }
  const target = (await rpc(1, 'audit_link_targets', { ...base, p_limit: 1 })).json.items[0];
  // M4.7a: the most linked of the first 25 pages in URL order (the seed does not calculate inlink counts).
  let linked = { total: -1 };
  for (const candidate of (await rpc(1, 'audit_pages', base)).json.items) {
    const { total } = (await rpc(1, 'audit_page_inlinks', { ...base, p_page_id: candidate.id, p_limit: 1 })).json;
    if (total > linked.total) linked = { id: candidate.id, total };
  }
  return [
    [`${label} overview`, 'audit_run_overview', base],
    [`${label} facets`, 'audit_finding_facets', base],
    [`${label} facets, combined filters + search`, 'audit_finding_facets',
      { ...base, p_filters: { severity: ['high', 'medium'], category: ['metadata'], attribution: ['website'], q: 'bench' } }],
    [`${label} findings, first page (25)`, 'audit_findings', base],
    [`${label} findings, next page (cursor)`, 'audit_findings', { ...base, p_cursor: first.next_cursor }],
    [`${label} findings, combined filters + search`, 'audit_findings',
      { ...base, p_filters: { severity: ['high', 'medium'], category: ['metadata'], attribution: ['website'], q: 'bench' } }],
    [`${label} facets, evidence + origin + rule (M4.7c)`, 'audit_finding_facets',
      { ...base, p_filters: { evidence: ['observed', 'advisory'], origin: 'page_rule', rule: ['metadata.title.missing', 'metadata.title.too_long'] } }],
    [`${label} findings, evidence filter (M4.7c)`, 'audit_findings', { ...base, p_filters: { evidence: ['advisory'] } }],
    [`${label} findings, evidence filter, next page (M4.7c)`, 'audit_findings',
      { ...base, p_filters: { evidence: ['advisory'] }, p_cursor: (await rpc(1, 'audit_findings', { ...base, p_filters: { evidence: ['advisory'] } })).json.next_cursor }],
    [`${label} findings, affected-page URL search`, 'audit_findings', { ...base, p_filters: { q: '/p/12' } }],
    [`${label} findings, title sort, 100`, 'audit_findings', { ...base, p_sort: 'title', p_limit: 100 }],
    [`${label} findings of one page`, 'audit_findings', { ...base, p_filters: { page_id: page.id } }],
    [`${label} site findings listing one page`, 'audit_findings', { ...base, p_filters: { affects_page_id: page.id } }],
    [`${label} finding detail`, 'audit_finding', { ...base, p_finding_id: first.items[0].id }],
    [`${label} affected pages of the widest finding`, 'audit_finding_pages', { ...base, p_finding_id: wide.id }],
    [`${label} pages, URL sort (25)`, 'audit_pages', base],
    [`${label} pages, findings-per-page sort (100)`, 'audit_pages', { ...base, p_sort: 'findings', p_limit: 100 }],
    [`${label} pages, status filter + search`, 'audit_pages', { ...base, p_filters: { status_class: ['2xx', '4xx'], q: '/p/1' } }],
    [`${label} pages, not in sitemap + with findings, words sort (M4.7d)`, 'audit_pages',
      { ...base, p_filters: { in_sitemap: false, has_findings: true }, p_sort: 'words' }],
    [`${label} pages, HTTP status sort (M4.7d)`, 'audit_pages', { ...base, p_sort: 'http_status' }],
    [`${label} page detail`, 'audit_page', { ...base, p_page_id: page.id }],
    [`${label} link targets`, 'audit_link_targets', base],
    [`${label} link referrers`, 'audit_link_referrers', { ...base, p_check_id: target.id }],
    [`${label} link targets, outcome group + search (M4.7e)`, 'audit_link_targets',
      { ...base, p_filters: { outcome: ['access_restricted', 'temporarily_unreachable'], q: '/p/' }, p_sort: 'outcome' }],
    [`${label} one link target (M4.7e)`, 'audit_link_target', { ...base, p_check_id: target.id }],
    [`${label} pages, non-indexable with reasons`, 'audit_pages', { ...base, p_filters: { indexability: ['non_indexable'] } }],
    [`${label} incoming links of the most linked page`, 'audit_page_inlinks', { ...base, p_page_id: linked.id }],
    [`${label} incoming links, 100 per page`, 'audit_page_inlinks', { ...base, p_page_id: linked.id, p_limit: 100 }],
  ];
}

const plan = [
  ...(await scenarios(runs['10'], '10p')),
  ...(await scenarios(runs['100'], '100p')),
  ...(await scenarios(run300, '300p')),
  ['history, first page', 'audit_history', { p_project_id: project }],
  ['comparison 300p vs 300p, first page', 'audit_compare', { p_project_id: project, p_base_run_id: runs['300old'], p_run_id: run300 }],
  ['comparison 300p vs 300p, resolved only', 'audit_compare',
    { p_project_id: project, p_base_run_id: runs['300old'], p_run_id: run300, p_filters: { class: ['resolved'] } }],
];

const results = [];
for (const [name, fn, body] of plan) {
  const times = [];
  let bytes = 0;
  let total = null;
  const runs = fn === 'audit_compare' ? Math.max(5, Math.ceil(iterations / 4)) : iterations;
  for (let i = 0; i < runs + 2; i += 1) {
    const result = await rpc(1, fn, body);
    if (i >= 2) times.push(result.ms);
    bytes = result.bytes;
    total = result.json.total ?? null;
  }
  results.push({ name, fn, n: runs, p50: quantile(times, 0.5), p95: quantile(times, 0.95), bytes, total });
  process.stderr.write('.');
}

// Concurrency: 10 users (three tenants) each load a dashboard (5 requests) at the same moment; 5 rounds.
const third = await fixtures(3);
const dashboards = [
  { user: 1, project, run: run300 },
  { user: 2, project: other.project, run: other.runs['300'] },
  { user: 3, project: third.project, run: third.runs['300'] },
];
const concurrent = [];
const walls = [];
for (let round = 0; round < 5; round += 1) {
  const started = performance.now();
  const requests = Array.from({ length: 10 }, (_, index) => dashboards[index % 3]).flatMap(({ user, project: p, run }) => [
    rpc(user, 'audit_run_overview', { p_project_id: p, p_run_id: run }),
    rpc(user, 'audit_finding_facets', { p_project_id: p, p_run_id: run }),
    rpc(user, 'audit_findings', { p_project_id: p, p_run_id: run }),
    rpc(user, 'audit_pages', { p_project_id: p, p_run_id: run }),
    rpc(user, 'audit_history', { p_project_id: p }),
  ]);
  concurrent.push(...(await Promise.all(requests)).map((result) => result.ms));
  walls.push(performance.now() - started);
}

// Isolation: bench user 2 cannot read org 1's run, and the dashboard requests stay bounded.
const isolation = (await rpc(2, 'audit_findings', scope(run300))).json.status;

const report = {
  measured_at: new Date().toISOString(),
  iterations,
  results,
  concurrency: { requests: concurrent.length, p50: quantile(concurrent, 0.5), p95: quantile(concurrent, 0.95), round_wall_p50: quantile(walls, 0.5), round_wall_max: Math.max(...walls) },
  isolation,
};
process.stderr.write('\n');
const fmt = (value) => value.toFixed(1);
console.log('| Query | p50 ms | p95 ms | bytes | total |\n|---|---|---|---|---|');
for (const row of results) console.log(`| ${row.name} | ${fmt(row.p50)} | ${fmt(row.p95)} | ${row.bytes} | ${row.total ?? ''} |`);
console.log(`\nConcurrency: ${report.concurrency.requests} requests (10 users x 5, three tenants, 5 rounds): p50 ${fmt(report.concurrency.p50)} ms, p95 ${fmt(report.concurrency.p95)} ms; round wall p50 ${fmt(report.concurrency.round_wall_p50)} ms, max ${fmt(report.concurrency.round_wall_max)} ms`);
console.log(`Isolation: bench user 2 reading org 1's run -> ${isolation}`);
if (outFile) writeFileSync(outFile, JSON.stringify(report, null, 2));
