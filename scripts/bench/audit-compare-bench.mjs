// M4.8a: public.audit_compare on the LOCAL stack through PostgREST (RLS applies), seeded with scripts/bench/audit-seed.sql.
//   node scripts/bench/audit-compare-bench.mjs [iterations=15] [out.json]
// Each scenario's first call is reported as "first" (cold when the database was just restarted), then two warm-up calls
// are discarded and `iterations` calls are measured. Concurrency runs N comparisons at once over the tenants that have a
// 300 vs 300 pair. Refuses any non-local API URL. Back up first (`npm run db:local -- backup`) and restore that backup afterwards.
import { createHmac } from 'node:crypto';
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

const iterations = Number(process.argv[2] ?? 15);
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
const q = (values, p) => { const s = [...values].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]; };

async function fixtures(user) {
  const project = (await call(user, `projects?select=id&name=eq.${encodeURIComponent(`Bench site ${user}`)}`)).json[0].id;
  const history = (await rpc(user, 'audit_history', { p_project_id: project, p_filters: { scope: ['site'] }, p_limit: 10 })).json.items;
  const runs = Object.fromEntries(history.map((run) => [`${run.pages_total}${run === history.find((r) => r.pages_total === run.pages_total) ? '' : 'old'}`, run.id]));
  return { project, runs };
}
const tenants = { 1: await fixtures(1), 2: await fixtures(2), 3: await fixtures(3) };
const cmp = (user, extra = {}) => ({ p_project_id: tenants[user].project, p_base_run_id: tenants[user].runs['300old'], p_run_id: tenants[user].runs['300'], ...extra });
const walk = async (extra, pages) => {
  let cursor = null;
  for (let i = 1; i < pages; i += 1) cursor = (await rpc(1, 'audit_compare', cmp(1, { ...extra, p_cursor: cursor }))).json.next_cursor;
  return cursor;
};

const plan = [
  ['first page (25)', cmp(1)],
  ['next page (cursor 2)', async () => cmp(1, { p_cursor: await walk({}, 2) })],
  ['page 5 (cursor)', async () => cmp(1, { p_cursor: await walk({}, 5) })],
  ['100 per page', cmp(1, { p_limit: 100 })],
  ['class: resolved', cmp(1, { p_filters: { class: ['resolved'] } })],
  ['class: not_reassessed', cmp(1, { p_filters: { class: ['not_reassessed'] } })],
  ['source: website', cmp(1, { p_filters: { source: 'website' } })],
  ['source: limitations', cmp(1, { p_filters: { source: 'limitations' } })],
  ['search: "title"', cmp(1, { p_filters: { q: 'title' } })],
  ['sort: severity, page 3', async () => cmp(1, { p_sort: 'severity', p_cursor: await walk({ p_sort: 'severity' }, 3) })],
  ['sort: title', cmp(1, { p_sort: 'title' })],
  ['combined: class+severity+category+source+q', cmp(1, { p_filters: { class: ['persistent', 'resolved'], severity: ['high', 'medium'], category: ['metadata'], source: 'website', q: 'missing' } })],
  ['counts only (limit 1)', cmp(1, { p_limit: 1 })],
];
const results = [];
for (const [name, spec] of plan) {
  const body = typeof spec === 'function' ? await spec() : spec;
  const times = [];
  let last;
  let first;
  for (let i = 0; i < iterations + 2; i += 1) {
    last = await rpc(1, 'audit_compare', body);
    if (i === 0) first = last.ms;
    if (i >= 2) times.push(last.ms);
  }
  results.push({ name, n: iterations, first, p50: q(times, 0.5), p95: q(times, 0.95), max: Math.max(...times), bytes: last.bytes, total: last.json.total });
  process.stderr.write('.');
}
const users = [1, 2, 3].filter((u) => tenants[u].runs['300old']);
const concurrency = [];
for (const n of [3, 5, 10]) {
  const lat = []; const walls = [];
  for (let round = 0; round < 5; round += 1) {
    const t = performance.now();
    lat.push(...(await Promise.all(Array.from({ length: n }, (_, i) => rpc(users[i % users.length], 'audit_compare', cmp(users[i % users.length]))))).map((r) => r.ms));
    walls.push(performance.now() - t);
  }
  concurrency.push({ n, p50: q(lat, 0.5), p95: q(lat, 0.95), wall_p50: q(walls, 0.5), wall_max: Math.max(...walls) });
}
const isolation = (await rpc(2, 'audit_compare', cmp(1))).json.status;
const report = { iterations, results, concurrency, isolation };
for (const r of results) {
  console.log(`${r.name.padEnd(46)} first ${r.first.toFixed(0).padStart(5)} p50 ${r.p50.toFixed(0).padStart(5)} p95 ${r.p95.toFixed(0).padStart(5)} max ${r.max.toFixed(0).padStart(5)} ms ${String(r.bytes).padStart(7)} B total ${r.total}`);
}
for (const c of concurrency) console.log(`concurrency ${c.n}: p50 ${c.p50.toFixed(0)} p95 ${c.p95.toFixed(0)} wall p50 ${c.wall_p50.toFixed(0)} max ${c.wall_max.toFixed(0)}`);
console.log(`isolation (tenant 2 on tenant 1's runs): ${isolation}`);
if (outFile) writeFileSync(outFile, JSON.stringify(report, null, 2));
