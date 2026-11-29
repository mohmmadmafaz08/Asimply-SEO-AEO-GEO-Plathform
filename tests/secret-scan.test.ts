import assert from 'node:assert/strict';
import { test } from 'node:test';
import { forbiddenPath, scanText } from '../scripts/secret-patterns.mjs';

// Synthetic values, assembled at run time so this file never contains a matching string.
const fake = (prefix: string, length = 32) => prefix + 'A1b2C3d4'.repeat(8).slice(0, length);

test('detects credentials and reports a fingerprint, never the value', () => {
  const key = fake('sk_' + 'live_');
  const findings = scanText(`const k = '${key}';`);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].type, 'Clerk secret key');
  assert.match(findings[0].fingerprint, /^[0-9a-f]{10}$/);
  assert.ok(!JSON.stringify(findings).includes(key));
});

test('detects secrets assigned in env syntax, with their line number', () => {
  const findings = scanText(`# config\nFIRECRAWL_${'API_KEY'}=${fake('x')}\n`);
  assert.deepEqual(findings.map((f) => [f.type, f.line]), [['Secret assigned in env syntax', 2]]);
});

test('ignores empty templates, publishable keys and public placeholders', () => {
  assert.deepEqual(scanText(`CLERK_${'SECRET_KEY'}=\nVITE_CLERK_PUBLISHABLE_KEY=${fake('pk_' + 'test_')}\n`), []);
  assert.deepEqual(scanText('Use a key that starts with sk_test_ from the dashboard.'), []);
});

test('ignores the public Supabase local-development JWT but flags real ones', () => {
  const jwt = (claims: object) => ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify(claims)).toString('base64url'), 'c2lnbmF0dXJlLXZhbHVlLXg'].join('.');
  assert.deepEqual(scanText(jwt({ iss: 'supabase-demo', role: 'service_role' })), []);
  assert.equal(scanText(jwt({ iss: 'supabase', role: 'service_role', ref: 'abc' })).length, 1);
});

test('refuses secret files by path and allows the value-free templates', () => {
  assert.equal(forbiddenPath('.env.local'), 'environment file');
  assert.equal(forbiddenPath('.env.e2e.local'), 'environment file');
  assert.equal(forbiddenPath('apps/web/.env'), 'environment file');
  assert.equal(forbiddenPath('playwright/.clerk/user.json'), 'saved Clerk test session');
  assert.equal(forbiddenPath('supabase/.temp/pooler-url'), 'Supabase CLI local state');
  assert.equal(forbiddenPath('certs\\server.pem'), 'key or certificate file');
  assert.equal(forbiddenPath('.env.example'), null);
  assert.equal(forbiddenPath('.env.e2e.example'), null);
  assert.equal(forbiddenPath('src/env.ts'), null);
});
