// Local algorithm-update tools (docs/testing/algorithm-updates-local.md). Local stack only.
//
//   npx tsx scripts/updates-local.ts ingest
//     Fetches Google's official Search Status Dashboard feed (public JSON) and stores it through the same lease and
//     store functions the scheduled ingestion uses. Run it twice to see the second run change nothing.
//   npx tsx scripts/updates-local.ts seed --member <clerk user id>:<owner|admin|editor|viewer> [--member ...]
//     Creates, or replaces, ONE organization with a fixed id, "Algorithm validation (synthetic)", with one project per
//     scenario in scripts/updates-seed-data.ts, filled with SYNTHETIC Search Console rows anchored on the dates of a REAL
//     completed official update. Then assesses every project twice (the second run must store the same results).
//   npx tsx scripts/updates-local.ts assess <project id>
//     Runs the impact engine for one local project (reads local data only; calls no external service).
//   npx tsx scripts/updates-local.ts remove
//     Deletes the synthetic organization.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { localStack } from './dev-stack.mjs';
import { normalizeUrl, urlHash } from '../supabase/functions/_shared/crawl/url-normalize.ts';
import { pacificDate } from '../supabase/functions/_shared/seo/updates/parse.ts';
import { syncUpdates, type UpdatesStore } from '../supabase/functions/_shared/seo/updates/sync.ts';
import { type ImpactStore, runImpact } from '../supabase/functions/_shared/seo/updates/impact/run.ts';
import { addDays, type Anchor, COUNTRY_SHARES, daysFor, DEVICE_SHARES, type Scenario, siteTotals, split, STANDARD_ITEMS } from './updates-seed-data.ts';

export const UPDATES_ORG = '6d720000-0000-4000-8000-000000000001';
const SCENARIOS: { key: Scenario; name: string; n: number }[] = [
  { key: 'decline', name: 'Synthetic: decline after an update', n: 1 }, { key: 'improvement', name: 'Synthetic: improvement after an update', n: 2 },
  { key: 'stable', name: 'Synthetic: no material change', n: 3 }, { key: 'mixed', name: 'Synthetic: mixed page changes', n: 4 },
  { key: 'missing_days', name: 'Synthetic: missing days', n: 5 }, { key: 'short_history', name: 'Synthetic: insufficient history', n: 6 },
  { key: 'no_traffic', name: 'Synthetic: no search traffic', n: 7 },
];
const ROLES = new Set(['owner', 'admin', 'editor', 'viewer']);
const projectId = (n: number) => `6d720000-0000-4000-8000-0000000000a${n}`;
const domain = (key: Scenario) => `${key.replace('_', '-')}.updates.test`;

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
const parse = (text: string) => (text ? JSON.parse(text) : null);

const updatesStore: UpdatesStore = {
  begin: async (source, lease) => psql(`select public.search_updates_sync_begin(${q(source)}, ${lease});`) || null,
  store: async (source, token, items) => parse(psql(`select public.search_updates_store(${q(source)}, ${q(token)}, ${json(items)});`)),
  fail: async (source, token, code) => { psql(`select public.search_updates_sync_fail(${q(source)}, ${q(token)}, ${q(code)});`); },
};

const impactStore: ImpactStore = {
  begin: async (id) => Number(psql(`select public.seo_monitoring_begin(${q(id)});`)),
  dataRange: async (id) => parse(psql(`select public.seo_update_data_range(${q(id)});`)),
  updates: async () => parse(psql(`select coalesce(jsonb_agg(u order by u.start_date desc), '[]') from (select id, kind, title, status, start_date,
    end_date, revision, docs_url from public.search_updates order by start_date desc limit 200) as u;`)),
  siteDays: async (id, start, end) => parse(psql(`select public.seo_update_site_days(${q(id)}, ${q(start)}, ${q(end)});`)),
  evidence: async (id, query) => parse(psql(`select public.seo_update_impact_evidence(${q(id)}, ${q(query.post.start)}, ${q(query.post.end)},
    ${q(query.baseline.start)}, ${q(query.baseline.end)}, ${q(query.rolloutStart)});`)),
  settings: async (id) => parse(psql(`select thresholds from public.seo_monitoring_settings where project_id = ${q(id)};`)),
  save: async (id, payload) => parse(psql(`select public.seo_store_update_assessments(${q(id)}, ${json(payload)});`)),
};

async function pageKey(url: string): Promise<string> {
  const normalized = normalizeUrl(url);
  if (!normalized.ok) fail(`Cannot normalize ${url}`);
  return urlHash(normalized.normalizedUrl);
}

/** The most recent completed official core update with at least 28 final days after it: the synthetic scenarios' anchor. */
function anchorUpdate(end: string): Anchor & { id: string; title: string } {
  const row = psql(`select json_build_object('id', id, 'title', title, 'start', start_date, 'end', end_date) from public.search_updates
    where kind = 'core_update' and status = 'completed' and end_date <= ${q(addDays(end, -28))}::date order by start_date desc limit 1;`);
  if (!row) fail('No completed official core update is stored yet: run `npx tsx scripts/updates-local.ts ingest` first.');
  return JSON.parse(row);
}

async function searchConsoleRows(project: string, scenario: Scenario, anchor: Anchor, end: string): Promise<string[]> {
  const keys = new Map<string, string>();
  for (const item of STANDARD_ITEMS) keys.set(item.path, await pageKey(`https://${domain(scenario)}${item.path}`));
  const base = `${q(project)}, ${q(UPDATES_ORG)}, 'web'`;
  const fetched: string[] = []; const totals: string[] = []; const dims: string[] = [];
  for (const day of daysFor(scenario, anchor, end)) {
    const sets: [string, number][] = [['date', day.rows.length ? 1 : 0], ['query', day.rows.length], ['page', day.rows.length],
      ['query_page', day.rows.length], ['device', day.rows.length ? 3 : 0], ['country', day.rows.length ? 3 : 0]];
    for (const [set, count] of sets) fetched.push(`(${base}, ${q(set)}, ${q(day.date)}, ${count}, false)`);
    if (!day.rows.length) continue;
    const site = siteTotals(day.rows);
    totals.push(`(${base}, ${q(day.date)}, ${site.clicks}, ${site.impressions}, ${site.position ?? 'null'})`);
    for (const row of day.rows) {
      const url = `https://${domain(scenario)}${row.item.path}`;
      const metrics = `${row.clicks}, ${row.impressions}, ${row.position ?? 'null'}`;
      const key = bytea(keys.get(row.item.path)!);
      dims.push(`(${base}, 'query', ${q(day.date)}, ${q(row.item.query)}, null, null, ${metrics})`,
        `(${base}, 'page', ${q(day.date)}, ${q(url)}, null, ${key}, ${metrics})`,
        `(${base}, 'query_page', ${q(day.date)}, ${q(row.item.query)}, ${q(url)}, ${key}, ${metrics})`);
    }
    for (const [shares, dimension] of [[DEVICE_SHARES, 'device'], [COUNTRY_SHARES, 'country']] as const) {
      const clicks = new Map(split(site.clicks, shares)); const impressions = new Map(split(site.impressions, shares));
      for (const [key] of shares) {
        dims.push(`(${base}, ${q(dimension)}, ${q(day.date)}, ${q(key)}, null, null, ${clicks.get(key)}, ${impressions.get(key)}, ${site.position ?? 'null'})`);
      }
    }
  }
  const insert = (table: string, columns: string, tuples: string[]) => (tuples.length ? [`insert into public.${table} (${columns}) values ${tuples.join(',\n')};`] : []);
  return [...insert('gsc_fetched_days', 'project_id, organization_id, search_type, dimension_set, date, rows, truncated', fetched),
    ...insert('gsc_daily_totals', 'project_id, organization_id, search_type, date, clicks, impressions, position', totals),
    ...insert('gsc_dimension_daily', 'project_id, organization_id, search_type, dimension, date, key, key2, page_key_hash, clicks, impressions, position', dims)];
}

/** Decline scenario extras: a saved keyword, two audits (a finding new in the later one), an inspection and an applied title change. */
async function declineExtras(project: string, owner: string, anchor: Anchor): Promise<string[]> {
  const url = `https://${domain('decline')}/pricing`;
  const key = await pageKey(url);
  const sha = (text: string) => createHash('sha256').update(text).digest('hex');
  const id = (suffix: string) => `6d720000-0000-4000-8000-0000000000${suffix}`;
  const at = (date: string) => `${date} 10:00:00+00`;
  // What a real site run records, so audit_compare can tell a new finding from one the earlier audit did not check.
  const manifest = { engine: 'v2', extractor_version: 'html-v3', rules: { 'metadata.description.missing': 1 } };
  const signals = Object.fromEntries(['rendered_head', 'source_head', 'response_headers', 'redirects', 'headings', 'links', 'images', 'structured_data',
    'questions', 'entities', 'content'].map((name) => [name, 'collected']));
  const stats = { extractor_version: 'html-v3', word_count_source: 'html', truncated_fields: [] };
  const audit = (run: string, page: string, finished: string, title: string, description: string | null, findings: number) => [
    `insert into public.analysis_runs (id, project_id, organization_id, scope, page_limit, status, stage, pages_done, pages_total, findings_count, requested_by,
      started_at, finished_at, created_at, engine_version, rule_manifest) values (${q(run)}, ${q(project)}, ${q(UPDATES_ORG)}, 'site', 10, 'succeeded', 'completed', 1, 1, ${findings}, ${q(owner)},
      ${q(at(finished))}, ${q(at(finished))}, ${q(at(finished))}, 'v2', ${json(manifest)});`,
    `insert into public.analysis_pages (id, run_id, project_id, organization_id, url, final_url, normalized_url, url_hash, http_status, title, meta_description, headings,
      internal_link_count, external_link_count, word_count, fetched_at, depth, source, fetch_status, indexability, signal_status, content_stats)
      values (${q(page)}, ${q(run)}, ${q(project)},
      ${q(UPDATES_ORG)}, ${q(url)}, ${q(url)}, ${q(url)}, ${bytea(key)}, 200, ${q(title)}, ${q(description)}, '[]'::jsonb, 0, 0, 420, ${q(at(finished))}, 1, 'link', 'fetched', 'indexable',
      ${json(signals)}, ${json(stats)});`];
  const change = addDays(anchor.start, 5);
  return [
    `insert into public.seo_saved_keywords (project_id, organization_id, keyword, source, tags, created_by, topic_group, target_page_key)
      values (${q(project)}, ${q(UPDATES_ORG)}, 'web design pricing plans', 'search_console', array['synthetic'], ${q(owner)}, 'Pricing', ${bytea(key)});`,
    ...audit(id('b1'), id('c1'), addDays(anchor.start, -10), 'Web design pricing plans | Demo studio', 'Compare the pricing plans (synthetic).', 0),
    ...audit(id('b2'), id('c2'), addDays(anchor.end, 20), 'Plans | Demo studio', null, 1),
    `insert into public.analysis_findings (run_id, page_id, project_id, organization_id, rule_id, rule_version, category, severity, title, description,
      recommendation, evidence, scope, origin, attribution, fingerprint) values (${q(id('b2'))}, ${q(id('c2'))}, ${q(project)}, ${q(UPDATES_ORG)},
      'metadata.description.missing', 1, 'metadata', 'medium', 'Meta description is missing', 'The page has no meta description (synthetic finding).',
      'Add a meta description.', '{}'::jsonb, 'page', 'page_rule', 'website', ${bytea(sha(`finding:${project}`))});`,
    `insert into public.gsc_url_inspections (project_id, organization_id, page_key, property_url, page_url, verdict, coverage_state, indexing_state,
      page_fetch_state, robots_txt_state, last_crawl_time, requested_by, inspected_at) values (${q(project)}, ${q(UPDATES_ORG)}, ${bytea(key)},
      ${q(`sc-domain:${domain('decline')}`)}, ${q(url)}, 'PASS', 'Submitted and indexed', 'INDEXING_ALLOWED', 'SUCCESSFUL', 'ALLOWED',
      now() - interval '6 days', ${q(owner)}, now() - interval '1 day');`,
    // What an M6 WordPress write leaves behind (an applied and verified title change), marked synthetic in its events.
    `insert into public.seo_tasks (id, project_id, organization_id, source, title, action, priority, effort, horizon, page_display, page_key, action_type,
      status, completion_source, created_at, status_changed_at, created_by, updated_by) values (${q(id('d1'))}, ${q(project)}, ${q(UPDATES_ORG)}, 'manual', 'Set the SEO title of the pricing page',
      'Shorten the SEO title (synthetic validation data).', 'medium', 'low', 'week', ${q(url)}, ${bytea(key)}, 'set_seo_title', 'verified', 'integration',
      ${q(at(change))}, ${q(at(change))}, ${q(owner)}, ${q(owner)});`,
    ...[['created', null, 'suggested'], ['approved', 'awaiting_approval', 'approved'], ['applied', 'approved', 'applied'], ['verified', 'applied', 'verified']]
      .map(([event, from, to]) => `insert into public.seo_task_events (task_id, project_id, organization_id, event, from_status, to_status, actor, created_at, details)
        values (${q(id('d1'))}, ${q(project)}, ${q(UPDATES_ORG)}, ${q(event)}, ${q(from)}, ${q(to)}, ${q(event === 'created' || event === 'approved' ? owner : 'asimply')},
        ${q(at(change))}, '{"synthetic": true}'::jsonb);`),
  ];
}

// Deleting the organization removes everything in it (ON DELETE CASCADE). Refused if it holds a stored Google token.
const guard = `do $$ begin
  if exists (select 1 from public.gsc_connections c join public.projects p on p.id = c.project_id where p.organization_id = ${q(UPDATES_ORG)}
    and c.refresh_token_ciphertext is not null)
  then raise exception 'The algorithm validation organization has a real Google connection; refusing to replace it.'; end if; end $$;
  delete from public.organizations where id = ${q(UPDATES_ORG)};`;

async function seed(args: string[]) {
  const members = args.flatMap((arg, i) => (args[i - 1] === '--member' ? [arg] : [])).map((value) => {
    const [user, role] = value.split(':');
    if (!/^user_[A-Za-z0-9]{10,64}$/.test(user ?? '') || !ROLES.has(role ?? '')) fail(`Invalid --member ${value} (expected user_…:role).`);
    return { user, role };
  });
  if (!members.some((m) => m.role === 'owner')) fail('Give at least one --member <clerk user id>:owner.');
  const owner = members.find((m) => m.role === 'owner')!.user;
  const end = addDays(pacificDate(new Date().toISOString()), -3);
  const anchor = anchorUpdate(end);
  const statements = [`insert into public.organizations (id, name, company_type, created_by) values (${q(UPDATES_ORG)}, 'Algorithm validation (synthetic)', 'Agency', ${q(owner)});`,
    ...members.map((m) => `insert into public.organization_members (organization_id, user_id, role) values (${q(UPDATES_ORG)}, ${q(m.user)}, ${q(m.role)});`)];
  for (const s of SCENARIOS) {
    const project = projectId(s.n);
    statements.push(`insert into public.projects (id, organization_id, name, domain, normalized_url, verification_status, verification_method, verified_at)
        values (${q(project)}, ${q(UPDATES_ORG)}, ${q(s.name)}, ${q(domain(s.key))}, ${q(`https://${domain(s.key)}/`)}, 'verified', 'html_meta', now());`,
      `insert into public.business_contexts (project_id, industry, target_locations, products_services, target_audience, competitor_urls)
        values (${q(project)}, 'Web design studio (synthetic algorithm-update scenario)', array['Synthetic'], array['Website design'], 'Small businesses', array[]::text[]);`,
      ...await searchConsoleRows(project, s.key, anchor, end));
    if (s.key === 'decline') statements.push(...await declineExtras(project, owner, anchor));
  }
  psql(`begin; ${guard}\n${statements.join('\n')}\ncommit;`);
  const today = pacificDate(new Date().toISOString());
  const results: Record<string, unknown> = {};
  for (const s of SCENARIOS) {
    const first = await runImpact(impactStore, projectId(s.n), today);
    const second = await runImpact(impactStore, projectId(s.n), today);
    const outcome = psql(`select outcome || ' / ' || stage from public.seo_update_assessments where project_id = ${q(projectId(s.n))} and update_id = ${q(anchor.id)};`);
    results[s.key] = { project: projectId(s.n), anchorOutcome: outcome, first, second };
  }
  console.log(JSON.stringify({ organization: UPDATES_ORG, end, anchor, results }, null, 2));
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'ingest') {
    console.log(JSON.stringify(await syncUpdates(updatesStore, { fetch: (input, init) => fetch(input, init) })));
  } else if (command === 'seed') {
    await seed(args);
  } else if (command === 'assess') {
    if (!/^[0-9a-f-]{36}$/.test(args[0] ?? '')) fail('Usage: assess <project id>');
    console.log(JSON.stringify(await runImpact(impactStore, args[0], pacificDate(new Date().toISOString()))));
  } else if (command === 'remove') {
    psql(`begin; ${guard} commit;`);
    console.log('Removed the algorithm validation organization.');
  } else {
    fail('Usage: npx tsx scripts/updates-local.ts ingest | seed --member <user>:owner | assess <project id> | remove');
  }
}

await main();
