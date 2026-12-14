// Local monitoring validation workspace (docs/testing/monitoring-local.md). Creates, or replaces, ONE organization with a
// fixed id, "Monitoring validation (synthetic)", with one project per scenario in scripts/monitoring-seed-data.ts, filled
// with SYNTHETIC Search Console rows. It then runs the real monitoring engine (runMonitoring) through the same database
// functions the worker uses, twice, to show that a second evaluation of the same data updates events instead of
// duplicating them. Nothing outside this organization is read or written; Google, Gemini and WordPress are not called.
// Local stack only. The projects have no active Google connection, so the scheduler never picks them up.
//
//   npx tsx scripts/monitoring-local-seed.ts --member <clerk user id>:<owner|admin|editor|viewer> [--member ...]
//   npx tsx scripts/monitoring-local-seed.ts --remove
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { localStack } from './dev-stack.mjs';
import { normalizeUrl, urlHash } from '../supabase/functions/_shared/crawl/url-normalize.ts';
import { type MonitoringStore, runMonitoring } from '../supabase/functions/_shared/seo/monitoring/run.ts';
import {
  COUNTRY_SHARES, daysFor, DEVICE_SHARES, itemDay, itemsFor, type Scenario, siteTotals, split,
} from './monitoring-seed-data.ts';

export const MONITORING_ORG = '6d710000-0000-4000-8000-000000000001';
const SCENARIOS: { key: Scenario; name: string; n: number }[] = [
  { key: 'decline', name: 'Synthetic: sustained decline', n: 1 }, { key: 'stable', name: 'Synthetic: stable site', n: 2 },
  { key: 'improvement', name: 'Synthetic: improvement', n: 3 }, { key: 'low_volume', name: 'Synthetic: low volume', n: 4 },
  { key: 'missing_days', name: 'Synthetic: missing days', n: 5 }, { key: 'new_site', name: 'Synthetic: new site', n: 6 },
  { key: 'revoked', name: 'Synthetic: authorization revoked', n: 7 },
];
const ROLES = new Set(['owner', 'admin', 'editor', 'viewer']);
const projectId = (n: number) => `6d710000-0000-4000-8000-0000000000a${n}`;
const domain = (key: Scenario) => `${key.replace('_', '-')}.monitoring.test`;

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
const bytea = (hex: string) => `'\\x${hex}'::bytea`;

async function pageKey(url: string): Promise<string> {
  const normalized = normalizeUrl(url);
  if (!normalized.ok) fail(`Cannot normalize ${url}`);
  return urlHash(normalized.normalizedUrl);
}

/** The engine's store, over psql in the local database container (the same functions the worker calls). */
const store: MonitoringStore = {
  begin: async (id) => Number(psql(`select public.seo_monitoring_begin(${q(id)});`)),
  lastFinalDay: async (id) => psql(`select max(date) from public.gsc_fetched_days where project_id = ${q(id)} and search_type = 'web' and dimension_set = 'date';`) || null,
  inputs: async (id, end) => JSON.parse(psql(`select public.seo_monitoring_inputs(${q(id)}, ${q(end)});`)),
  investigation: async (id, query) => JSON.parse(psql(`select public.seo_event_investigation(${q(id)}, ${q(query.scope)},
    ${query.subjectKey ? bytea(query.subjectKey) : 'null'}, ${q(query.current.start)}, ${q(query.current.end)}, ${q(query.baseline.start)}, ${q(query.baseline.end)});`)),
  save: async (id, payload) => JSON.parse(psql(`select public.seo_store_monitoring(${q(id)}, ${json(payload)});`)),
};

async function searchConsoleRows(org: string, project: string, scenario: Scenario, end: string): Promise<string[]> {
  const rows: string[] = [];
  const values = (table: string, columns: string, tuples: string[]) => tuples.length && rows.push(`insert into public.${table} (${columns}) values ${tuples.join(',\n')};`);
  const keys = new Map<string, string>();
  for (const item of itemsFor(scenario)) keys.set(item.path, await pageKey(`https://${domain(scenario)}${item.path}`));
  const fetched: string[] = []; const totals: string[] = []; const dims: string[] = [];
  const base = `${q(project)}, ${q(org)}, 'web'`;
  for (const day of daysFor(scenario, end)) {
    const items = itemsFor(scenario).map((item) => itemDay(scenario, item, day));
    const site = siteTotals(items);
    totals.push(`(${base}, ${q(day.date)}, ${site.clicks}, ${site.impressions}, ${site.position ?? 'null'})`);
    for (const row of items) {
      const url = `https://${domain(scenario)}${row.item.path}`;
      const metrics = `${row.clicks}, ${row.impressions}, ${row.position ?? 'null'}`;
      dims.push(`(${base}, 'query', ${q(day.date)}, ${q(row.item.query)}, null, null, ${metrics})`,
        `(${base}, 'page', ${q(day.date)}, ${q(url)}, null, ${bytea(keys.get(row.item.path)!)}, ${metrics})`,
        `(${base}, 'query_page', ${q(day.date)}, ${q(row.item.query)}, ${q(url)}, ${bytea(keys.get(row.item.path)!)}, ${metrics})`);
    }
    const clicks = new Map(split(site.clicks, DEVICE_SHARES)); const impressions = new Map(split(site.impressions, DEVICE_SHARES));
    for (const [device] of DEVICE_SHARES) dims.push(`(${base}, 'device', ${q(day.date)}, ${q(device)}, null, null, ${clicks.get(device)}, ${impressions.get(device)}, ${site.position ?? 'null'})`);
    const cClicks = new Map(split(site.clicks, COUNTRY_SHARES)); const cImpressions = new Map(split(site.impressions, COUNTRY_SHARES));
    for (const [country] of COUNTRY_SHARES) dims.push(`(${base}, 'country', ${q(day.date)}, ${q(country)}, null, null, ${cClicks.get(country)}, ${cImpressions.get(country)}, ${site.position ?? 'null'})`);
    for (const [set, count] of [['date', 1], ['query', items.length], ['page', items.length], ['query_page', items.length], ['device', 3], ['country', 3]] as const) {
      fetched.push(`(${base}, ${q(set)}, ${q(day.date)}, ${count}, false)`);
    }
  }
  values('gsc_fetched_days', 'project_id, organization_id, search_type, dimension_set, date, rows, truncated', fetched);
  values('gsc_daily_totals', 'project_id, organization_id, search_type, date, clicks, impressions, position', totals);
  values('gsc_dimension_daily', 'project_id, organization_id, search_type, dimension, date, key, key2, page_key_hash, clicks, impressions, position', dims);
  return rows;
}

/** Decline scenario extras: a monitored keyword and page, an audit finding, a URL inspection and a recorded title change. */
async function declineExtras(org: string, project: string, owner: string, end: string): Promise<string[]> {
  const url = `https://${domain('decline')}/pricing`;
  const key = await pageKey(url);
  const run = '6d710000-0000-4000-8000-0000000000b1';
  const page = '6d710000-0000-4000-8000-0000000000c1';
  const task = '6d710000-0000-4000-8000-0000000000d1';
  const changedAt = `${new Date(Date.parse(`${end}T00:00:00Z`) - 9 * 86_400_000).toISOString().slice(0, 10)} 10:00:00+00`;
  const sha = (text: string) => createHash('sha256').update(text).digest('hex');
  return [
    `insert into public.seo_saved_keywords (project_id, organization_id, keyword, source, tags, created_by, topic_group, target_page_key)
      values (${q(project)}, ${q(org)}, 'web design pricing plans', 'search_console', array['synthetic'], ${q(owner)}, 'Pricing', ${bytea(key)});`,
    `insert into public.seo_monitored_pages (project_id, organization_id, page_key, created_by) values (${q(project)}, ${q(org)}, ${bytea(key)}, ${q(owner)});`,
    `insert into public.analysis_runs (id, project_id, organization_id, scope, page_limit, status, stage, pages_done, pages_total, findings_count, requested_by,
      started_at, finished_at, engine_version) values (${q(run)}, ${q(project)}, ${q(org)}, 'site', 10, 'succeeded', 'completed', 1, 1, 1, ${q(owner)},
      now() - interval '2 days', now() - interval '2 days', 'v2');`,
    `insert into public.analysis_pages (id, run_id, project_id, organization_id, url, final_url, normalized_url, http_status, title, meta_description, headings,
      internal_link_count, external_link_count, word_count, fetched_at, depth, source, fetch_status, indexability) values (${q(page)}, ${q(run)}, ${q(project)},
      ${q(org)}, ${q(url)}, ${q(url)}, ${q(url)}, 200, 'Plans | Demo studio', null, '[]'::jsonb, 0, 0, 420, now() - interval '2 days', 1, 'link', 'fetched', 'indexable');`,
    `insert into public.analysis_findings (run_id, page_id, project_id, organization_id, rule_id, rule_version, category, severity, title, description,
      recommendation, evidence, scope, origin, attribution, fingerprint) values (${q(run)}, ${q(page)}, ${q(project)}, ${q(org)}, 'metadata.description.missing', 1,
      'metadata', 'medium', 'Meta description is missing', 'The page has no meta description (synthetic finding).', 'Add a meta description.',
      '{}'::jsonb, 'page', 'page_rule', 'website', ${bytea(sha(`finding:${project}`))});`,
    `insert into public.gsc_url_inspections (project_id, organization_id, page_key, property_url, page_url, verdict, coverage_state, indexing_state,
      page_fetch_state, robots_txt_state, last_crawl_time, requested_by, inspected_at) values (${q(project)}, ${q(org)}, ${bytea(key)},
      ${q(`sc-domain:${domain('decline')}`)}, ${q(url)}, 'PASS', 'Submitted and indexed', 'INDEXING_ALLOWED', 'SUCCESSFUL', 'ALLOWED',
      now() - interval '6 days', ${q(owner)}, now() - interval '1 day');`,
    // What an M6 WordPress write leaves behind (approved, applied and verified title change), marked synthetic in its events.
    `insert into public.seo_tasks (id, project_id, organization_id, source, title, action, priority, effort, horizon, page_display, page_key, action_type,
      status, completion_source, created_by, updated_by) values (${q(task)}, ${q(project)}, ${q(org)}, 'manual', 'Set the SEO title of the pricing page',
      'Shorten the SEO title (synthetic validation data).', 'medium', 'low', 'week', ${q(url)}, ${bytea(key)}, 'set_seo_title', 'verified', 'integration',
      ${q(owner)}, ${q(owner)});`,
    `insert into public.seo_task_executions (task_id, project_id, organization_id, action_type, field, target_url, revision, before_value, before_hash,
      proposed_value, proposed_by, proposed_at, approval_digest, approved_revision, approved_by, approved_role, approved_at, applied_hash, applied_at, verified_at)
      values (${q(task)}, ${q(project)}, ${q(org)}, 'set_seo_title', 'title', ${q(url)}, 1, 'Web design pricing plans | Demo studio',
      ${q(sha('Web design pricing plans | Demo studio'))}, 'Plans | Demo studio', ${q(owner)}, ${q(changedAt)}, ${q(randomBytes(32).toString('hex'))}, 1,
      ${q(owner)}, 'owner', ${q(changedAt)}, ${q(sha('Plans | Demo studio'))}, ${q(changedAt)}, ${q(changedAt)});`,
    ...[['created', null, 'suggested'], ['approved', 'awaiting_approval', 'approved'], ['applied', 'approved', 'applied'], ['verified', 'applied', 'verified']]
      .map(([event, from, to]) => `insert into public.seo_task_events (task_id, project_id, organization_id, event, from_status, to_status, actor, created_at, details)
        values (${q(task)}, ${q(project)}, ${q(org)}, ${q(event)}, ${q(from)}, ${q(to)}, ${q(event === 'created' || event === 'approved' ? owner : 'asimply')},
        ${q(changedAt)}, '{"synthetic": true}'::jsonb);`),
  ];
}

async function main() {
  const remove = process.argv.includes('--remove');
  const members = process.argv.flatMap((arg, i) => (process.argv[i - 1] === '--member' ? [arg] : [])).map((value) => {
    const [user, role] = value.split(':');
    if (!/^user_[A-Za-z0-9]{10,64}$/.test(user ?? '') || !ROLES.has(role ?? '')) fail(`Invalid --member ${value} (expected user_…:role).`);
    return { user, role };
  });
  if (!remove && !members.some((m) => m.role === 'owner')) fail('Give at least one --member <clerk user id>:owner.');
  // Deleting the organization removes everything in it (ON DELETE CASCADE). Refused if it holds a Google connection
  // with a stored token: that would mean it was used for something real.
  const guard = `do $$ begin
    if exists (select 1 from public.gsc_connections c join public.projects p on p.id = c.project_id where p.organization_id = ${q(MONITORING_ORG)}
      and c.refresh_token_ciphertext is not null)
    then raise exception 'The monitoring validation organization has a real Google connection; refusing to replace it.'; end if; end $$;
    delete from public.organizations where id = ${q(MONITORING_ORG)};`;
  if (remove) {
    psql(`begin; ${guard} commit;`);
    console.log('Removed the monitoring validation organization.');
    return;
  }
  const owner = members.find((m) => m.role === 'owner')!.user;
  const end = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
  const statements = [`insert into public.organizations (id, name, company_type, created_by) values (${q(MONITORING_ORG)}, 'Monitoring validation (synthetic)', 'Agency', ${q(owner)});`,
    ...members.map((m) => `insert into public.organization_members (organization_id, user_id, role) values (${q(MONITORING_ORG)}, ${q(m.user)}, ${q(m.role)});`)];
  for (const s of SCENARIOS) {
    const project = projectId(s.n);
    statements.push(`insert into public.projects (id, organization_id, name, domain, normalized_url, verification_status, verification_method, verified_at)
        values (${q(project)}, ${q(MONITORING_ORG)}, ${q(s.name)}, ${q(domain(s.key))}, ${q(`https://${domain(s.key)}/`)}, 'verified', 'html_meta', now());`,
      `insert into public.business_contexts (project_id, industry, target_locations, products_services, target_audience, competitor_urls)
        values (${q(project)}, 'Web design studio (synthetic monitoring scenario)', array['Synthetic'], array['Website design'], 'Small businesses', array[]::text[]);`,
      ...await searchConsoleRows(MONITORING_ORG, project, s.key, end));
    if (s.key === 'decline') statements.push(...await declineExtras(MONITORING_ORG, project, owner, end));
    if (s.key === 'revoked') {
      statements.push(`insert into public.gsc_connections (project_id, organization_id, status, property_url, property_type, permission_level, connected_by,
        property_selected_at, last_sync_at, last_error_code, last_error_at) values (${q(project)}, ${q(MONITORING_ORG)}, 'reauth_required',
        ${q(`sc-domain:${domain(s.key)}`)}, 'domain', 'siteOwner', ${q(owner)}, now() - interval '30 days', now() - interval '2 days', 'GOOGLE_AUTH_REVOKED', now() - interval '1 day');`);
    }
  }
  psql(`begin; ${guard}\n${statements.join('\n')}\ncommit;`);

  const results: Record<string, unknown> = {};
  for (const s of SCENARIOS) {
    const first = await runMonitoring(store, projectId(s.n));
    const second = await runMonitoring(store, projectId(s.n));
    results[s.key] = { project: projectId(s.n), first, second };
  }
  console.log(JSON.stringify({ organization: MONITORING_ORG, end, results }, null, 2));
}

await main();
