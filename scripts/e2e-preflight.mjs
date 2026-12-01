#!/usr/bin/env node
// Signed-in E2E preflight. Checks configuration without printing any credential value.
// Usage: npm run test:e2e:preflight
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import { localQueryArgs } from './e2e-local-stack.mjs';

const require = createRequire(import.meta.url);
const results = [];
const ok = (label, detail = '') => results.push({ level: 'ok', label, detail });
const fail = (label, fix) => results.push({ level: 'fail', label, detail: fix });
const warn = (label, detail) => results.push({ level: 'warn', label, detail });
const mask = (value) => (value.length <= 6 ? '***' : `${value.slice(0, 3)}…${value.slice(-3)}`);
const maskEmail = (email) => email.replace(/^(.{2}).*(@.*)$/, '$1…$2');

function gitIgnored(path) {
  return spawnSync('git', ['check-ignore', '-q', path], { stdio: 'ignore' }).status === 0;
}

// 1. Project directory
const root = process.cwd();
const pkg = existsSync('package.json') ? JSON.parse(readFileSync('package.json', 'utf8')) : null;
if (pkg && existsSync('playwright.config.ts') && existsSync('tests/e2e/authenticated')) ok('Project directory', root);
else fail('Project directory', `Run this from the repository root (the folder with package.json and playwright.config.ts). Current: ${root}`);

// 2. Dependencies
// Checked by package.json: @clerk/testing exposes only subpath exports, so it cannot be require.resolve()d by name.
for (const name of ['@playwright/test', '@clerk/testing', 'dotenv']) {
  if (existsSync(resolve('node_modules', name, 'package.json'))) ok(`Dependency ${name}`);
  else fail(`Dependency ${name}`, 'Run: npm install');
}

// 3. Environment file
const envFile = resolve('.env.e2e.local');
if (!existsSync(envFile)) {
  fail('.env.e2e.local', 'Create it from the template. PowerShell: Copy-Item .env.e2e.example .env.e2e.local   (bash: cp .env.e2e.example .env.e2e.local)');
} else if (!gitIgnored('.env.e2e.local')) {
  fail('.env.e2e.local is ignored by git', 'It must be git-ignored. Check the .env* rule in .gitignore.');
} else {
  ok('.env.e2e.local', 'exists and is git-ignored');
}
loadEnv({ path: '.env.e2e.local', quiet: true });
loadEnv({ path: '.env.local', quiet: true });
const env = {
  CLERK_PUBLISHABLE_KEY: process.env.CLERK_PUBLISHABLE_KEY || process.env.VITE_CLERK_PUBLISHABLE_KEY || '',
  CLERK_SECRET_KEY: process.env.CLERK_SECRET_KEY || '',
  E2E_CLERK_USER_EMAIL: process.env.E2E_CLERK_USER_EMAIL || '',
  E2E_PROJECT_ID: process.env.E2E_PROJECT_ID || '',
};

// 4. Required variable names
for (const [name, value] of Object.entries(env)) {
  if (value) ok(`Variable ${name}`, 'set');
  else fail(`Variable ${name}`, name === 'CLERK_PUBLISHABLE_KEY'
    ? 'Missing from .env.local (VITE_CLERK_PUBLISHABLE_KEY) and .env.e2e.local.'
    : `Add ${name}=… to .env.e2e.local (see docs/testing/authenticated-e2e.md).`);
}

// 5. Clerk development configuration
let clerkUserId = null;
if (env.CLERK_PUBLISHABLE_KEY && env.CLERK_SECRET_KEY) {
  if (!env.CLERK_PUBLISHABLE_KEY.startsWith('pk_test_')) fail('Clerk publishable key is a development key', 'Use the development instance (pk_test_…).');
  else ok('Clerk publishable key is a development key');
  if (env.CLERK_SECRET_KEY.startsWith('sk_live_')) fail('Clerk secret key is a development key', 'A production secret key (sk_live_…) must not be used for testing. Use the development instance secret key (sk_test_…).');
  else if (!env.CLERK_SECRET_KEY.startsWith('sk_test_')) fail('Clerk secret key format', 'Expected a development secret key starting with sk_test_.');
  else {
    ok('Clerk secret key is a development key');
    const frontendApi = Buffer.from(env.CLERK_PUBLISHABLE_KEY.replace(/^pk_test_/, ''), 'base64').toString('utf8').replace(/\$$/, '');
    try {
      const headers = { authorization: `Bearer ${env.CLERK_SECRET_KEY}` };
      const domains = await fetch('https://api.clerk.com/v1/domains', { headers });
      if (domains.status === 401) fail('Clerk secret key accepted', 'Clerk rejected the secret key. Copy it again from Dashboard → API keys (development).');
      else {
        const body = await domains.json();
        const hosts = (body.data ?? []).map((domain) => (domain.frontend_api_url ?? '').replace(/^https?:\/\//, ''));
        if (hosts.includes(frontendApi)) ok('Clerk keys belong to the same instance');
        else if (hosts.length === 0) warn('Clerk keys belong to the same instance', 'Could not confirm (no domains returned); the sign-in step will fail if they do not match.');
        else fail('Clerk keys belong to the same instance', `The secret key is from a different Clerk instance than the app's publishable key. In Clerk Dashboard open the instance whose Frontend API is ${frontendApi}, then copy its secret key.`);
        const sameInstance = hosts.length === 0 || hosts.includes(frontendApi);
        // A user found through another instance's key cannot sign in to this app, so do not report one.
        if (env.E2E_CLERK_USER_EMAIL && sameInstance) {
          const users = await fetch(`https://api.clerk.com/v1/users?email_address=${encodeURIComponent(env.E2E_CLERK_USER_EMAIL)}`, { headers });
          const list = users.ok ? await users.json() : [];
          if (!Array.isArray(list) || list.length === 0) fail(`Clerk test user ${maskEmail(env.E2E_CLERK_USER_EMAIL)}`, 'Not found. Run: npm run test:e2e:user  (creates it in the development instance)');
          else if (list.length > 1) fail('Clerk test user is unique', 'More than one user has this email.');
          else {
            const user = list[0];
            clerkUserId = user.id;
            if (user.banned || user.locked) fail('Clerk test user is usable', 'The user is banned or locked.');
            else if (user.two_factor_enabled) fail('Clerk test user has no MFA', 'Sign-in tokens do not satisfy MFA. Disable MFA for the test user.');
            else ok('Clerk test user exists', `${maskEmail(env.E2E_CLERK_USER_EMAIL)} (${mask(user.id)})`);
          }
        }
      }
    } catch (error) {
      fail('Clerk API reachable', `Could not reach api.clerk.com (${error.code ?? error.name}). Check the network.`);
    }
  }
}

// 6. Project access for the test user, on the isolated local stack the signed-in E2E tests use
//    (ADR 0004). Never the hosted project: the local snapshot loader grants the viewer role there.
if (clerkUserId && /^[0-9a-f-]{36}$/i.test(env.E2E_PROJECT_ID)) {
  const sql = `select coalesce((select m.role from public.organization_members m join public.projects p on p.organization_id = m.organization_id where p.id = '${env.E2E_PROJECT_ID}' and m.user_id = '${clerkUserId.replace(/[^A-Za-z0-9_]/g, '')}'), 'none') as role, (select count(*) from public.analysis_runs where project_id = '${env.E2E_PROJECT_ID}' and status = 'succeeded') as succeeded_runs`;
  const load = 'Run: npm run test:e2e:db -- load   (loads the snapshot into the local stack; the test user becomes a viewer there)';
  try {
    // No shell: the SQL is passed as one argument, unmodified (a shell would split and re-quote it).
    const out = execFileSync('supabase', localQueryArgs(sql), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const role = /"role":\s*"([a-z]+)"/.exec(out)?.[1] ?? 'unknown';
    const runs = Number(/"succeeded_runs":\s*(\d+)/.exec(out)?.[1] ?? 0);
    if (role === 'viewer') ok('Test user can read the project (local stack)', 'viewer');
    else if (role === 'none') fail('Test user can read the project (local stack)', `No membership. ${load}`);
    else warn('Test user role (local stack)', `${role}: viewer is recommended so the database refuses writes`);
    if (runs >= 2) ok('Project has at least two succeeded analyses (local stack)', String(runs));
    else fail('Project has at least two succeeded analyses (local stack)', `Found ${runs}. ${load}`);
  } catch {
    fail('Local Supabase stack reachable', `Could not query the local stack. Start Docker, run: supabase start, then ${load.slice(5)}`);
  }
}

// 7. App configuration and server
const appEnv = existsSync('.env.local') ? readFileSync('.env.local', 'utf8') : '';
for (const name of ['VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY', 'VITE_CLERK_PUBLISHABLE_KEY']) {
  if (new RegExp(`^${name}=\\S`, 'm').test(appEnv)) ok(`App setting ${name}`, 'set in .env.local');
  else fail(`App setting ${name}`, `Add ${name} to .env.local (the app needs it to start).`);
}
try {
  const response = await fetch('http://localhost:4173', { signal: AbortSignal.timeout(2000) });
  ok('App server', `reachable on :4173 (HTTP ${response.status}); Playwright will reuse it`);
} catch {
  ok('App server', 'not running on :4173; Playwright starts it automatically');
}

// 8. Playwright browser
try {
  const { chromium } = require('@playwright/test');
  if (existsSync(chromium.executablePath())) ok('Playwright Chromium installed');
  else fail('Playwright Chromium installed', 'Run: npx playwright install chromium');
} catch {
  fail('Playwright Chromium installed', 'Run: npx playwright install chromium');
}

// 9. Saved session is never committed
if (gitIgnored('playwright/.clerk/user.json')) ok('Saved session is ignored by git', 'playwright/.clerk/');
else fail('Saved session is ignored by git', 'Add playwright/.clerk/ to .gitignore.');

const icon = { ok: '✓', warn: '!', fail: '✗' };
for (const result of results) console.log(`${icon[result.level]} ${result.label}${result.detail ? ` — ${result.detail}` : ''}`);
const failures = results.filter((result) => result.level === 'fail').length;
console.log(failures ? `\n${failures} check(s) need attention. Fix the first ✗ above, then run this again.` : '\nReady: npm run test:e2e');
process.exit(failures ? 1 : 0);
