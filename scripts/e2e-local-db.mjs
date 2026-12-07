#!/usr/bin/env node
// Isolated signed-in E2E database (ADR 0004): copies one organization's persisted analysis
// data from the hosted DEVELOPMENT project into the local Supabase stack, and gives the
// Clerk test user a viewer membership there. The hosted project is only read.
//
// Usage: npm run test:e2e:db -- export   read-only query of the hosted project -> snapshot file
//        npm run test:e2e:db -- load     snapshot -> local stack (replaces that organization only)
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { config as loadEnv } from 'dotenv';

loadEnv({ path: '.env.e2e.local', quiet: true });

const SNAPSHOT = 'playwright/.local/e2e-snapshot.json';
const LOCAL_OWNER = 'e2e_local_owner';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TABLES = ['projects', 'business_contexts', 'analysis_runs', 'analysis_dispatch_outbox',
  'analysis_pages', 'analysis_findings', 'provider_usage'];

function stop(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}

function query(args) {
  const result = spawnSync('supabase', ['db', 'query', '--output-format', 'json', ...args], { encoding: 'utf8' });
  if (result.status !== 0) {
    const detail = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.split('\n')
      .filter((line) => /error|ERROR|violat|denied|does not exist/i.test(line)).slice(0, 5).join('\n');
    stop(`supabase db query failed:\n${detail || 'no error detail returned'}`);
  }
  const start = result.stdout.indexOf('{');
  return start < 0 ? null : JSON.parse(result.stdout.slice(start));
}

function exportSnapshot() {
  const projectId = process.env.E2E_PROJECT_ID ?? '';
  if (!UUID.test(projectId)) stop('Set E2E_PROJECT_ID (a project UUID) in .env.e2e.local.');
  const byRun = (table) => `(select coalesce(json_agg(t), '[]') from public.${table} t
    join public.analysis_runs r on r.id = t.run_id where r.organization_id = org.id)`;
  const sql = `with org as (select organization_id as id from public.projects where id = '${projectId}')
    select json_build_object(
      'organization', (select row_to_json(o) from public.organizations o, org where o.id = org.id),
      'projects', (select coalesce(json_agg(p), '[]') from public.projects p, org where p.organization_id = org.id),
      'business_contexts', (select coalesce(json_agg(b), '[]') from public.business_contexts b
        join public.projects p on p.id = b.project_id, org where p.organization_id = org.id),
      'analysis_runs', (select coalesce(json_agg(r), '[]') from public.analysis_runs r, org where r.organization_id = org.id),
      'analysis_dispatch_outbox', ${byRun('analysis_dispatch_outbox')},
      'analysis_pages', (select coalesce(json_agg(g), '[]') from public.analysis_pages g, org where g.organization_id = org.id),
      'analysis_findings', (select coalesce(json_agg(f), '[]') from public.analysis_findings f, org where f.organization_id = org.id),
      'provider_usage', (select coalesce(json_agg(u), '[]') from public.provider_usage u, org where u.organization_id = org.id)
    ) as snapshot from org`;
  const snapshot = query(['--remote', '--read-only', sql])?.rows?.[0]?.snapshot;
  if (!snapshot?.organization) stop('E2E_PROJECT_ID was not found in the hosted project.');
  // No real user identities leave the hosted project: owners become a local placeholder.
  snapshot.organization.created_by = LOCAL_OWNER;
  for (const run of snapshot.analysis_runs) run.requested_by = LOCAL_OWNER;
  mkdirSync('playwright/.local', { recursive: true });
  writeFileSync(SNAPSHOT, JSON.stringify(snapshot));
  const counts = Object.fromEntries(TABLES.map((table) => [table, snapshot[table].length]));
  console.log(`✓ Snapshot written to ${SNAPSHOT}`, counts);
}

async function clerkTestUserId() {
  const secret = process.env.CLERK_SECRET_KEY ?? '';
  const email = process.env.E2E_CLERK_USER_EMAIL ?? '';
  if (!secret.startsWith('sk_test_')) stop('CLERK_SECRET_KEY must be a development key (sk_test_…).');
  if (!/\+clerk_test@/i.test(email)) stop('Set E2E_CLERK_USER_EMAIL to the +clerk_test address in .env.e2e.local.');
  const response = await fetch(`https://api.clerk.com/v1/users?email_address=${encodeURIComponent(email)}`,
    { headers: { authorization: `Bearer ${secret}` } });
  if (!response.ok) stop(`Clerk API returned HTTP ${response.status}.`);
  const id = (await response.json())[0]?.id;
  if (!/^user_[A-Za-z0-9]+$/.test(id ?? '')) stop('Clerk test user not found. Run: npm run test:e2e:user');
  return id;
}

async function loadSnapshot() {
  let snapshot;
  try { snapshot = JSON.parse(readFileSync(SNAPSHOT, 'utf8')); } catch { stop(`No snapshot. Run: npm run test:e2e:db -- export`); }
  const orgId = snapshot.organization?.id;
  if (!UUID.test(orgId ?? '')) stop('Snapshot has no organization.');
  const userId = await clerkTestUserId();
  const json = JSON.stringify(snapshot);
  const suffix = randomBytes(6).toString('hex');
  const tag = `$snap_${suffix}$`;
  const block = `$load_${suffix}$`;
  // One statement (the CLI runs one per call), so the whole load is a single transaction.
  // Only columns present in the snapshot are inserted, so a snapshot taken before a migration
  // keeps the new columns' defaults; generated columns are never written.
  const sql = `do ${block}
  declare
    snapshot json := (${tag}${json}${tag})::json;
    target text;
    columns text;
  begin
    -- The snapshot organization belongs to the tests. If anyone else uses it (a real member or a Google
    -- connection), it holds development data: refuse instead of deleting it.
    if exists (select 1 from public.organization_members where organization_id = '${orgId}'
                 and user_id not in ('${LOCAL_OWNER}', '${userId}'))
       or exists (select 1 from public.gsc_connections c join public.projects p on p.id = c.project_id
                 where p.organization_id = '${orgId}') then
      raise exception 'E2E snapshot organization ${orgId} is in use as a development workspace; refusing to replace it. Back up (npm run db:local -- backup) and move that work to its own organization.';
    end if;
    delete from public.organizations where id = '${orgId}';
    insert into public.organizations select * from json_populate_record(null::public.organizations, snapshot -> 'organization');
    foreach target in array array[${TABLES.map((table) => `'${table}'`).join(', ')}] loop
      continue when json_array_length(snapshot -> target) = 0;
      select string_agg(quote_ident(c.column_name), ', ' order by c.ordinal_position) into columns
      from information_schema.columns as c
      where c.table_schema = 'public' and c.table_name = target and c.is_generated = 'NEVER'
        and c.column_name in (select json_object_keys(snapshot -> target -> 0));
      execute format('insert into public.%I (%s) %s select %s from json_populate_recordset(null::public.%I, $1 -> %L)',
        target, columns, case when target = 'provider_usage' then 'overriding system value' else '' end,
        columns, target, target) using snapshot;
    end loop;
    insert into public.organization_members (organization_id, user_id, role)
      values ('${orgId}', '${LOCAL_OWNER}', 'owner'), ('${orgId}', '${userId}', 'viewer')
      on conflict (organization_id, user_id) do update set role = excluded.role;
    -- Copied usage rows keep their ids; move the identity past them so new rows do not collide.
    perform setval(pg_get_serial_sequence('public.provider_usage', 'id'),
      greatest((select max(id) from public.provider_usage), 1));
  end ${block}`;
  const file = join(tmpdir(), `asimply-e2e-load-${process.pid}.sql`);
  writeFileSync(file, sql);
  try {
    // No --remote: the CLI targets the local stack.
    query(['--file', file]);
  } finally {
    rmSync(file, { force: true });
  }
  console.log('✓ Loaded the snapshot into the local stack; the test user is a viewer of its organization.');
}

const command = process.argv[2];
if (command === 'export') exportSnapshot();
else if (command === 'load') await loadSnapshot();
else stop('Usage: npm run test:e2e:db -- export | load');
