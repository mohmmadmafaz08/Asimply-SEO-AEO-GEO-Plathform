#!/usr/bin/env node
// Creates (or reuses) the dedicated Clerk test user in the DEVELOPMENT instance. Never prints
// secret values. Database access for signed-in E2E comes from the isolated local stack
// (npm run test:e2e:db -- load makes this user a viewer there); this script writes to no database.
// Usage: npm run test:e2e:user
import { config as loadEnv } from 'dotenv';

function stop(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}

// The former --grant-viewer option wrote a membership to the hosted (linked) project. Signed-in
// E2E runs only against the local stack (ADR 0004), so the option is refused, not silently ignored.
if (process.argv.includes('--grant-viewer')) {
  stop('--grant-viewer is no longer supported: it wrote to the hosted Supabase project. Signed-in E2E uses the '
    + 'isolated local stack. Run: npm run test:e2e:db -- load   (the test user becomes a viewer there)');
}

loadEnv({ path: '.env.e2e.local', quiet: true });
loadEnv({ path: '.env.local', quiet: true });

const secret = process.env.CLERK_SECRET_KEY ?? '';
const email = process.env.E2E_CLERK_USER_EMAIL ?? '';
const maskEmail = (value) => value.replace(/^(.{2}).*(@.*)$/, '$1…$2');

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

console.log('\nNext: load the E2E data into the local stack (the test user becomes a viewer there):\n'
  + '  npm run test:e2e:db -- load\nThen check everything with: npm run test:e2e:preflight');
