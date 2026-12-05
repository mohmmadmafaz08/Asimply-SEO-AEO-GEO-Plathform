import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  REQUIRED_RPCS, clerkDomain, configuredClerkDomain, functionsEnv, isLocalUrl, missingMigrations, missingRpcs,
  missingRpcsMessage, parseStatusEnv,
} from '../scripts/dev-env.mjs';

const pk = (domain: string) => `pk_test_${Buffer.from(`${domain}$`).toString('base64')}`;

test('status output is parsed and only local API URLs count as local', () => {
  const values = parseStatusEnv('API_URL="http://127.0.0.1:55321"\r\nPUBLISHABLE_KEY="sb_publishable_x"\n');
  assert.equal(values.API_URL, 'http://127.0.0.1:55321');
  assert.equal(values.PUBLISHABLE_KEY, 'sb_publishable_x');
  assert.ok(isLocalUrl('http://127.0.0.1:54321'));
  assert.ok(isLocalUrl('http://localhost:55321'));
  for (const url of ['https://abc.supabase.co', 'http://10.0.0.5:54321', 'https://127.0.0.1:54321', 'not a url', '']) {
    assert.equal(isLocalUrl(url), false, url);
  }
});

test('the Clerk domain is read from the publishable key and from config.toml', () => {
  assert.equal(clerkDomain(pk('working-lamb-9122.clerk.accounts.dev')), 'working-lamb-9122.clerk.accounts.dev');
  assert.equal(clerkDomain(undefined), null);
  assert.equal(clerkDomain('sk_test_abc'), null);
  assert.equal(clerkDomain(`pk_test_${Buffer.from('no-dollar').toString('base64')}`), null);
  const config = readFileSync('supabase/config.toml', 'utf8');
  assert.equal(configuredClerkDomain(config), 'working-lamb-9122.clerk.accounts.dev');
  assert.equal(configuredClerkDomain('[auth]\nenabled = true\n'), null);
});

test('missing migrations are listed in file order; applied ones and other files are ignored', () => {
  const files = ['20261216090000_audit_compare_v2.sql', '20261129130000_analysis_runs.sql', 'README.md',
    '20261209090200_audit_read_functions.sql'];
  assert.deepEqual(missingMigrations(files, ['20261129130000']),
    ['20261209090200_audit_read_functions.sql', '20261216090000_audit_compare_v2.sql']);
  assert.deepEqual(missingMigrations(files, ['20261129130000', '20261209090200', '20261216090000']), []);
});

test('every repository audit RPC is required, with the parameter names of its migration', () => {
  const sql = ['20261216090000_audit_compare_v2.sql', '20261209090200_audit_read_functions.sql']
    .map((file) => readFileSync(`supabase/migrations/${file}`, 'utf8')).join('\n');
  assert.equal(Object.keys(REQUIRED_RPCS).length, 13);
  for (const name of ['audit_run_overview', 'audit_compare']) assert.match(sql, new RegExp(`function public\\.${name}\\(`));
});

test('the RPC probe reports 404 as missing, other answers as present, and sends only null arguments', async () => {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const fetchImpl = async (url: string, init: { body: string }) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return { status: url.endsWith('/audit_compare') || url.endsWith('/audit_run_overview') ? 404 : 401 };
  };
  const missing = await missingRpcs('http://127.0.0.1:55321', 'key', fetchImpl as unknown as typeof fetch);
  assert.deepEqual(missing, ['audit_run_overview', 'audit_compare']);
  assert.equal(calls.length, 13);
  assert.deepEqual(calls[0].body, { p_project_id: null, p_run_id: null });
  for (const call of calls) assert.ok(Object.values(call.body).every((value) => value === null));
  assert.match(missingRpcsMessage('hosted', 'x.supabase.co', missing), /needs explicit approval/);
  assert.match(missingRpcsMessage('local', '127.0.0.1:55321', missing), /supabase migration up/);
});

test('the probe fails loudly when the backend is unreachable', async () => {
  const fetchImpl = async () => { throw new Error('ECONNREFUSED'); };
  await assert.rejects(missingRpcs('http://127.0.0.1:1', 'key', fetchImpl as unknown as typeof fetch));
});

test('functions env is local-only, derives Inngest and Clerk, and drops copied SUPABASE_* values', () => {
  const env: Record<string, string | undefined> = functionsEnv(
    { FIRECRAWL_API_KEY: 'fc', SUPABASE_URL: 'https://abc.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'x' },
    { apiUrl: 'http://127.0.0.1:55321', clerk: 'working-lamb-9122.clerk.accounts.dev' });
  assert.equal(env.FIRECRAWL_API_KEY, 'fc');
  assert.equal(env.SUPABASE_URL, undefined);
  assert.equal(env.SUPABASE_SERVICE_ROLE_KEY, undefined);
  assert.equal(env.INNGEST_SERVE_ORIGIN, 'http://127.0.0.1:55321');
  assert.equal(env.CLERK_JWT_ISSUER, 'https://working-lamb-9122.clerk.accounts.dev');
  assert.equal(env.ANALYSIS_SITE_SCOPE, 'local');
  assert.throws(() => functionsEnv({}, { apiUrl: 'https://abc.supabase.co', clerk: 'c' }), /local stack/);
});

test('the dev scripts never target the hosted project with the CLI', () => {
  for (const file of ['scripts/dev.mjs', 'scripts/dev-backend.mjs', 'scripts/dev-env.mjs']) {
    const source = readFileSync(file, 'utf8');
    for (const flag of ['--linked', '--remote', '--db-url', 'db push', 'functions deploy']) {
      assert.ok(!source.includes(flag), `${file}: ${flag}`);
    }
  }
});
