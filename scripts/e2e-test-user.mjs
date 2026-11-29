#!/usr/bin/env node
// Creates (or reuses) the dedicated Clerk test user in the DEVELOPMENT instance and, only
// when run with --grant-viewer, gives it read-only viewer access to the E2E project's
// organization. Never prints secret values.
// Usage: npm run test:e2e:user                     (create or reuse the Clerk user)
//        npm run test:e2e:user -- --grant-viewer   (also add viewer membership; asks Supabase to confirm)
import { spawnSync } from 'node:child_process';
import { config as loadEnv } from 'dotenv';

loadEnv({ path: '.env.e2e.local', quiet: true });
loadEnv({ path: '.env.local', quiet: true });

const secret = process.env.CLERK_SECRET_KEY ?? '';
const email = process.env.E2E_CLERK_USER_EMAIL ?? '';
const projectId = process.env.E2E_PROJECT_ID ?? '';
const grantViewer = process.argv.includes('--grant-viewer');
const maskEmail = (value) => value.replace(/^(.{2}).*(@.*)$/, '$1…$2');

function stop(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}

if (!secret || !email) stop('Set CLERK_SECRET_KEY and E2E_CLERK_USER_EMAIL in .env.e2e.local first (see docs/testing/authenticated-e2e.md).');
if (!secret.startsWith('sk_test_')) stop('Refusing to continue: CLERK_SECRET_KEY must be a DEVELOPMENT key (sk_test_…). Never use a production key for tests.');
if (!/\+clerk_test@/i.test(email)) stop('Use a +clerk_test address (e.g. asimply-e2e+clerk_test@example.com) so Clerk never sends it email.');

const headers = { authorization: `Bearer ${secret}`, 'content-type': 'application/json' };
const found = await fetch(`https://api.clerk.com/v1/users?email_address=${encodeURIComponent(email)}`, { headers });
if (found.status === 401) stop('Clerk rejected the secret key. Copy it again from Dashboard → API keys (development).');
if (!found.ok) stop(`Clerk API returned HTTP ${found.status} while looking up the user.`);
const existing = await found.json();
let user = Array.isArray(existing) ? existing[0] : undefined;

if (user) {
  console.log(`✓ Reusing existing Clerk test user ${maskEmail(email)}`);
} else {
  const created = await fetch('https://api.clerk.com/v1/users', {
    method: 'POST',
    headers,
    body: JSON.stringify({ email_address: [email], skip_password_requirement: true }),
  });
  if (!created.ok) {
    const body = await created.json().catch(() => ({}));
    stop(`Clerk could not create the user (HTTP ${created.status}): ${body.errors?.[0]?.long_message ?? body.errors?.[0]?.message ?? 'unknown error'}`);
  }
  user = await created.json();
  console.log(`✓ Created Clerk test user ${maskEmail(email)} in the development instance (no password)`);
}
if (user.two_factor_enabled) stop('The test user has MFA enabled. Disable it: sign-in tokens do not satisfy MFA.');

if (!grantViewer) {
  console.log('\nNext: give it read-only access to the E2E project\'s organization:\n  npm run test:e2e:user -- --grant-viewer');
  process.exit(0);
}

if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(projectId)) stop('Set E2E_PROJECT_ID to the project UUID in .env.e2e.local.');
if (!/^user_[A-Za-z0-9]+$/.test(user.id)) stop('Unexpected Clerk user ID format.');

// Viewer = read-only. Adds a membership row only; nothing else is changed.
const sql = `insert into public.organization_members (organization_id, user_id, role)
select p.organization_id, '${user.id}', 'viewer' from public.projects p where p.id = '${projectId}'
on conflict (organization_id, user_id) do nothing
returning role;`;
console.log('\nAdding viewer membership for the test user to the organization that owns E2E_PROJECT_ID.');
console.log('The Supabase CLI targets the linked project and will ask you to confirm this write.\n');
// No shell, so the SQL reaches the CLI as a single, unmodified argument.
const result = spawnSync('supabase', ['db', 'query', '--linked', sql], { stdio: 'inherit' });
if (result.status !== 0) stop('The membership was not added. Re-run and confirm the prompt, or run the SQL from docs/testing/authenticated-e2e.md in the Supabase SQL editor.');
console.log('\n✓ Done. Check everything with: npm run test:e2e:preflight');
