#!/usr/bin/env node
// Moves production app access from Clerk development user ids to Clerk production user ids.
// Prints user ids and row counts only; never keys or email addresses.
//
// Keys come from .env.migration.local (git-ignored; delete it when finished):
//   CLERK_DEV_SECRET_KEY=sk_test_...    CLERK_PROD_SECRET_KEY=sk_live_...
// Usage: node scripts/migrate-clerk-identities.mjs            (dry run: prints the plan)
//        node scripts/migrate-clerk-identities.mjs --apply    (links external_id, then rewrites ids)
import { execFileSync } from 'node:child_process';
import { config as loadEnv } from 'dotenv';
import { buildApplySql, planIdentityMigration } from './clerk-identity-plan.mjs';

const apply = process.argv.includes('--apply');
loadEnv({ path: '.env.migration.local', quiet: true });
const devKey = process.env.CLERK_DEV_SECRET_KEY ?? '';
const prodKey = process.env.CLERK_PROD_SECRET_KEY ?? '';
if (!devKey.startsWith('sk_test_')) throw new Error('CLERK_DEV_SECRET_KEY must be a development key (sk_test_)');
if (!prodKey.startsWith('sk_live_')) throw new Error('CLERK_PROD_SECRET_KEY must be a production key (sk_live_)');

async function clerk(key, path, init = {}) {
  const res = await fetch(`https://api.clerk.com/v1${path}`, {
    ...init, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
  });
  if (!res.ok) throw new Error(`Clerk ${init.method ?? 'GET'} ${path.split('?')[0]}: HTTP ${res.status}`);
  return res.json();
}

async function listUsers(key) {
  const users = [];
  for (let offset = 0; ; offset += 100) {
    const page = await clerk(key, `/users?limit=100&offset=${offset}`);
    users.push(...page.map((u) => ({
      id: u.id,
      externalId: u.external_id ?? null,
      verifiedEmails: u.email_addresses.filter((e) => e.verification?.status === 'verified').map((e) => e.email_address),
    })));
    if (page.length < 100) return users;
  }
}

function query(sql, { write = false } = {}) {
  // No shell: the SQL is passed as one argument, unmodified.
  const args = ['db', 'query', '--linked', write ? '--yes' : '--read-only', sql];
  const out = execFileSync('supabase', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return JSON.parse(out.slice(out.indexOf('{'))).rows ?? [];
}

const references = query(`select user_id as "userId", sum(m)::int as memberships, sum(o)::int as "orgsCreated" from (
  select user_id, 1 as m, 0 as o from public.organization_members
  union all select created_by, 0, 1 from public.organizations) t group by user_id order by user_id`);
const [devUsers, prodUsers] = await Promise.all([listUsers(devKey), listUsers(prodKey)]);
const plan = planIdentityMigration({ devUsers, prodUsers, references });

console.log(`Referenced user ids: ${references.length}. Planned: ${plan.mappings.length}. Blocked: ${plan.blocked.length}.`);
for (const m of plan.mappings) console.log(`  ${m.oldId} -> ${m.newId}  (memberships ${m.memberships}, organizations ${m.orgsCreated})`);
for (const b of plan.blocked) console.log(`  BLOCKED ${b.oldId}: ${b.reason}`);
if (!apply) { console.log('\nDry run. Nothing changed. Re-run with --apply to migrate the planned users.'); process.exit(0); }
if (plan.mappings.length === 0) { console.log('Nothing to apply.'); process.exit(0); }

// Link first: a re-run then matches by external_id, and history stays attributable.
for (const m of plan.mappings) {
  await clerk(prodKey, `/users/${m.newId}`, { method: 'PATCH', body: JSON.stringify({ external_id: m.oldId }) });
}
query(buildApplySql(plan.mappings), { write: true });
console.log(`Applied ${plan.mappings.length} mapping(s) in one transaction. Run again without --apply to confirm nothing is left.`);
