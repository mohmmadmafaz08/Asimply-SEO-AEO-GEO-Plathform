import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { localQueryArgs } from '../scripts/e2e-local-stack.mjs';

// Signed-in E2E runs against the isolated local Supabase stack only. These tests keep the
// tooling from reading or writing the hosted project.

test('the local query helper never targets the hosted project', () => {
  const args = localQueryArgs('select 1');
  assert.deepEqual(args.slice(0, 2), ['db', 'query']);
  for (const flag of ['--linked', '--remote', '--yes', '--db-url']) assert.ok(!args.includes(flag), flag);
  assert.equal(args.at(-1), 'select 1');
});

test('the preflight checks membership on the local stack, not the linked project', () => {
  const source = readFileSync(new URL('../scripts/e2e-preflight.mjs', import.meta.url), 'utf8');
  assert.ok(!source.includes('--linked'), 'no --linked query');
  assert.ok(source.includes('localQueryArgs'), 'uses the local query helper');
  assert.ok(!source.includes('--grant-viewer'), 'does not suggest the hosted write');
});

test('--grant-viewer refuses to write to the hosted project, before any network call', () => {
  const result = spawnSync(process.execPath, ['scripts/e2e-test-user.mjs', '--grant-viewer'], {
    encoding: 'utf8', env: { PATH: process.env.PATH ?? '' }, timeout: 20_000,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /hosted/i);
  assert.match(result.stderr, /test:e2e:db -- load/);
});
