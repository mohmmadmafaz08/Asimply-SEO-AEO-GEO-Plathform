// Local Competitor Intelligence validation (docs/testing/competitors-local.md). Local stack only.
//
//   npx tsx scripts/competitors-local.ts seed --member <clerk user id>:<owner|admin|editor|viewer> [--member ...]
//     Creates, or replaces, two organizations with fixed ids:
//     "Competitor validation (synthetic)": project 1 compared with four SYNTHETIC websites (reserved .example names, see
//     tests/helpers/competitor-scenario.ts) read twice, two weeks apart, plus one synthetic performance alert; project 2
//     has no competitor yet, for the browser workflow. The real crawler, rules and database functions run; only the
//     network is replaced.
//     "Competitor live reading (local)": one project for reading real public websites through the app itself.
//   npx tsx scripts/competitors-local.ts read <1|2> <site version 1|2>
//     Runs one analysis of a synthetic project on the synthetic websites (version 1 is dated two weeks ago, version 2 now).
//   npx tsx scripts/competitors-local.ts remove
//     Deletes both organizations.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { localStack } from './dev-stack.mjs';
import type { Clock } from '../supabase/functions/_shared/competitors/gate.ts';
import { type CompetitorStore, runCompetitorAnalysis } from '../supabase/functions/_shared/competitors/worker.ts';
import { BUSINESS, OWN_DOMAIN, RIVAL_A, RIVAL_B, RIVAL_BLOCKED, RIVAL_LOW, scenarioSite } from '../tests/helpers/competitor-scenario.ts';

const SYNTHETIC_ORG = '6d730000-0000-4000-8000-000000000001';
const LIVE_ORG = '6d730000-0000-4000-8000-000000000002';
const PROJECTS = { 1: '6d730000-0000-4000-8000-0000000000a1', 2: '6d730000-0000-4000-8000-0000000000a2', live: '6d730000-0000-4000-8000-0000000000a3' } as const;
const ALERT = '6d730000-0000-4000-8000-0000000000e1';
const ROLES = new Set(['owner', 'admin', 'editor', 'viewer']);
const DAY = 86_400_000;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const { dbContainer, apiUrl } = localStack();
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(apiUrl)) fail('Refusing: this tool runs only against the local Supabase stack.');

function psql(sql: string): string {
  const result = spawnSync('docker', ['exec', '-i', dbContainer, 'psql', '-U', 'postgres', '-d', 'postgres', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-At'],
    { input: sql, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) fail(`psql failed: ${result.stderr.trim().slice(0, 2000)}`);
  return result.stdout.trim();
}
const q = (value: string | null) => (value === null ? 'null' : `'${value.replace(/'/g, "''")}'`);
const json = (value: unknown) => `${q(JSON.stringify(value))}::jsonb`;
const list = (values: string[]) => `array[${values.map(q).join(', ')}]::text[]`;
const parse = (text: string) => (text ? JSON.parse(text) : null);
const day = (time: number) => new Date(time).toISOString().slice(0, 10);

/** The worker's store on the same service functions the Edge Function calls, through psql. */
const store: CompetitorStore = {
  start: async (run) => parse(psql(`select public.competitor_run_start(${q(run)});`)),
  previousSnapshot: async (run, id) => parse(psql(`select public.competitor_previous_snapshot(${q(run)}, ${q(id)});`)),
  async saveSnapshot(run, id, snapshot, report) {
    const { changes, ...comparison } = report ?? { changes: [] };
    return parse(psql(`select public.competitor_snapshot_store(${q(run)}, ${q(id)}, ${json(snapshot)}, ${json(report ? { ...comparison, changes: changes.length } : {})}, ${json(changes)});`));
  },
  finish: async (run, reused, error) => parse(psql(`select public.competitor_run_finish(${q(run)}, ${reused}, ${q(error)});`)).status,
  begin: async (project) => Number(psql(`select public.seo_monitoring_begin(${q(project)});`)),
  inputs: async (project) => parse(psql(`select public.competitor_inputs(${q(project)});`)),
  auditInputs: async (project) => parse(psql(`select public.seo_audit_inputs(${q(project)});`)),
  saveReport: async (project, generation, run, report, opportunities) =>
    parse(psql(`select public.competitor_report_store(${q(project)}, ${generation}, ${q(run)}, ${json(report)}, ${json(opportunities)});`)).stored,
};

/** One analysis on the synthetic websites. `at` dates the reading; the clock moves only when the crawler waits. */
async function read(project: string, version: 1 | 2, at: number) {
  const owner = psql(`select user_id from public.organization_members m join public.projects p on p.organization_id = m.organization_id
    where p.id = ${q(project)} and m.role = 'owner' limit 1;`);
  if (!owner) fail('Seed the validation organizations first.');
  const run = parse(psql(`select public.competitor_run_create(${q(project)}, 'manual', true, ${q(owner)});`));
  if (!run.created) fail('An analysis of this project is already active.');
  let time = at;
  const clock: Clock = { now: () => time, sleep: async (ms) => { time += ms; } };
  const result = await runCompetitorAnalysis(run.id, { run: (_id, step) => step() },
    { store, clock, fetcherFor: (target) => scenarioSite(target.domain, version, at).fetcher });
  psql(`update public.competitor_runs set created_at = ${q(new Date(at).toISOString())}, started_at = ${q(new Date(at).toISOString())},
    finished_at = ${q(new Date(time).toISOString())} where id = ${q(run.id)};`);
  return { run: run.id, ...result };
}

const guard = `delete from public.organizations where id in (${q(SYNTHETIC_ORG)}, ${q(LIVE_ORG)});`;

function project(id: string, org: string, name: string, domain: string, competitors: string[], industry: string): string {
  return `insert into public.projects (id, organization_id, name, domain, normalized_url, verification_status, verification_method, verified_at)
      values (${q(id)}, ${q(org)}, ${q(name)}, ${q(domain)}, ${q(`https://${domain}/`)}, 'verified', 'html_meta', now());
    insert into public.business_contexts (project_id, industry, target_locations, products_services, target_audience, competitor_urls)
      values (${q(id)}, ${q(industry)}, ${list(BUSINESS.targetLocations)}, ${list(BUSINESS.productsServices)}, ${q(BUSINESS.targetAudience)}, ${list(competitors)});`;
}

/** One synthetic alert whose weeks overlap the two readings, to show competitor changes beside a measured decline. */
function alert(now: number): string {
  const end = now - 3 * DAY;
  const evidence = { rule: 'Synthetic alert for validation.', baseline: 'The week before.', steps: ['Check the affected pages (synthetic).'],
    notes: ['This alert and its figures are synthetic.'] };
  return `insert into public.seo_performance_events (id, project_id, organization_id, fingerprint, rule_version, scope, metric, direction, severity, severity_basis, persistence,
      current_start, current_end, baseline_start, baseline_end, previous_value, current_value, absolute_change, relative_change, days_consistent, data_as_of, evidence)
    values (${q(ALERT)}, ${q(PROJECTS[1])}, ${q(SYNTHETIC_ORG)}, '\\x${createHash('sha256').update(ALERT).digest('hex')}'::bytea, 'monitor-v1', 'site', 'clicks', 'decline', 'medium',
      'Synthetic validation data.', 'this_week', ${q(day(end - 6 * DAY))}, ${q(day(end))}, ${q(day(end - 13 * DAY))}, ${q(day(end - 7 * DAY))}, 140, 98, -42, -0.3, 6, ${q(day(end))}, ${json(evidence)});
    insert into public.seo_performance_event_history (event_id, project_id, organization_id, kind, actor) values (${q(ALERT)}, ${q(PROJECTS[1])}, ${q(SYNTHETIC_ORG)}, 'detected', 'asimply');`;
}

async function seed(args: string[]) {
  const members = args.flatMap((arg, i) => (args[i - 1] === '--member' ? [arg] : [])).map((value) => {
    const [user, role] = value.split(':');
    if (!/^user_[A-Za-z0-9]{10,64}$/.test(user ?? '') || !ROLES.has(role ?? '')) fail(`Invalid --member ${value} (expected user_…:role).`);
    return { user, role };
  });
  const owner = members.find((m) => m.role === 'owner')?.user;
  if (!owner) fail('Give at least one --member <clerk user id>:owner.');
  const now = Date.now();
  const orgs = [[SYNTHETIC_ORG, 'Competitor validation (synthetic)'], [LIVE_ORG, 'Competitor live reading (local)']] as const;
  psql(`begin; ${guard}
    ${orgs.map(([id, name]) => `insert into public.organizations (id, name, company_type, created_by) values (${q(id)}, ${q(name)}, 'Agency', ${q(owner)});
      ${members.map((m) => `insert into public.organization_members (organization_id, user_id, role) values (${q(id)}, ${q(m.user)}, ${q(m.role)});`).join('\n')}`).join('\n')}
    ${project(PROJECTS[1], SYNTHETIC_ORG, 'Synthetic: compared twice', OWN_DOMAIN, [RIVAL_A, RIVAL_B], `${BUSINESS.industry} (synthetic)`)}
    ${project(PROJECTS[2], SYNTHETIC_ORG, 'Synthetic: no competitor yet', OWN_DOMAIN, [RIVAL_A, RIVAL_B], `${BUSINESS.industry} (synthetic)`)}
    ${project(PROJECTS.live, LIVE_ORG, 'Live: public websites', 'mafazstudios.netlify.app',
    ['https://www.appinventiv.com/', 'https://www.simform.com/', 'https://www.intellectsoft.net/'], BUSINESS.industry)}
    commit;`);
  for (const [domain, name, relevance] of [[RIVAL_A, 'Lattice Forge', 'high'], [RIVAL_B, 'Quill Copper', 'medium'], [RIVAL_LOW, 'Pine Street Bakery', 'low'],
    [RIVAL_BLOCKED, 'Closed Door Labs', 'unknown']] as const) {
    psql(`select public.competitor_add(${q(PROJECTS[1])}, ${json({ domain, host: domain, name, relevance, note: null, source: 'manual' })}, ${q(owner)});`);
  }
  const first = await read(PROJECTS[1], 1, now - 14 * DAY);
  const second = await read(PROJECTS[1], 2, now - 60_000 * 10);
  psql(alert(now));
  const counts = parse(psql(`select json_build_object('changes', (select count(*) from public.competitor_changes where project_id = ${q(PROJECTS[1])}),
    'opportunities', (select count(*) from public.competitor_opportunities where project_id = ${q(PROJECTS[1])} and detected));`));
  console.log(JSON.stringify({ synthetic: PROJECTS[1], empty: PROJECTS[2], live: PROJECTS.live, alert: ALERT, first, second, ...counts }, null, 2));
}

const [command, ...args] = process.argv.slice(2);
if (command === 'seed') await seed(args);
else if (command === 'read' && (args[0] === '1' || args[0] === '2') && (args[1] === '1' || args[1] === '2')) {
  console.log(JSON.stringify(await read(PROJECTS[Number(args[0]) as 1 | 2], Number(args[1]) as 1 | 2, Date.now() - (args[1] === '1' ? 14 * DAY : 2 * 60_000))));
} else if (command === 'remove') {
  psql(`begin; ${guard} commit;`);
  console.log('Removed the competitor validation organizations.');
} else fail('Usage: npx tsx scripts/competitors-local.ts seed --member <user>:owner | read <1|2> <version 1|2> | remove');
