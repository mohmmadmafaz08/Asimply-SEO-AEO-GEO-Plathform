import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classify } from '../scripts/guard-db-commands.mjs';
import {
  CHECK_DATABASE, ACTIVE_DATABASE, SafetyError, assertBackupId, backupId, fingerprintDifferences, resetRefusal,
  rowCounts,
} from '../scripts/local-db-lib.mjs';

test('the guard denies raw destructive database commands', () => {
  for (const command of [
    'supabase db reset --local',
    'supabase db reset',
    'C:\\Users\\me\\scoop\\shims\\supabase.exe db reset --local',
    '$env:SUPABASE_DB_PORT=1; supabase db reset --local --debug',
    'supabase stop --no-backup',
    'supabase db push --linked',
    'docker volume rm supabase_db_searchos-ai',
    'docker volume prune -f',
    'docker system prune -a --volumes',
    'docker rm -f supabase_db_searchos-ai',
    'psql -c "drop database postgres"',
    'dropdb -U postgres postgres',
  ]) {
    assert.equal(classify(command)?.decision, 'deny', command);
  }
});

test('the guard asks before the guarded workflow replaces data', () => {
  assert.equal(classify('npm run db:local -- reset --backup 20261207T162543Z --user-approved')?.decision, 'ask');
  assert.equal(classify('node scripts/local-db.mjs restore 20261207T162543Z --confirm-replace-local-data')?.decision, 'ask');
});

test('the guard allows ordinary and read-only commands', () => {
  for (const command of [
    'npm run db:local -- backup', 'npm run db:local -- list', 'npm run db:local -- rehearse 20261207T162543Z',
    'supabase status', 'supabase test db', 'supabase migration up --local', 'supabase stop',
    'docker ps -a', 'git status', `psql -c "drop database if exists ${CHECK_DATABASE}"`, '',
  ]) {
    assert.equal(classify(command), null, command);
  }
  assert.equal(classify(undefined), null);
});

test('backup ids are timestamped and validated', () => {
  assert.equal(backupId(new Date('2026-12-07T16:25:43.120Z')), '20261207T162543Z');
  assert.equal(backupId(new Date('2026-12-07T16:25:43Z'), 'pre-restore'), '20261207T162543Z-pre-restore');
  assert.throws(() => backupId(new Date(), '../x'), SafetyError);
  assert.equal(assertBackupId('20261207T162543Z-pre-restore'), '20261207T162543Z-pre-restore');
  for (const bad of ['', 'x', '../20261207T162543Z', '20261207T162543Z/../../etc']) {
    assert.throws(() => assertBackupId(bad), SafetyError, bad);
  }
  assert.notEqual(CHECK_DATABASE, ACTIVE_DATABASE);
});

test('fingerprint differences include changed, missing and extra tables', () => {
  const a = { 'public.a': '1:x', 'public.b': '2:y', 'public.c': '0:z' };
  const b = { 'public.a': '1:x', 'public.b': '2:CHANGED', 'public.d': '0:z' };
  assert.deepEqual(fingerprintDifferences(a, b), ['public.b', 'public.c', 'public.d']);
  assert.deepEqual(fingerprintDifferences(a, { ...a }), []);
  assert.deepEqual(rowCounts(a), { 'public.a': 1, 'public.b': 2, 'public.c': 0 });
});

test('a reset needs a fresh, verified backup of unchanged data', () => {
  const now = new Date('2026-12-07T17:00:00Z');
  const fingerprint = { 'public.organizations': '1:abc' };
  const manifest = { createdAt: '2026-12-07T16:50:00Z', fingerprint, verification: { ok: true } };
  assert.equal(resetRefusal(manifest, fingerprint, now), null);
  assert.match(resetRefusal({ ...manifest, verification: null }, fingerprint, now) ?? '', /isolated restore/);
  assert.match(resetRefusal({ ...manifest, verification: { ok: false } }, fingerprint, now) ?? '', /isolated restore/);
  assert.match(resetRefusal({ ...manifest, createdAt: '2026-12-07T16:00:00Z' }, fingerprint, now) ?? '', /older than 30 minutes/);
  assert.match(resetRefusal({ ...manifest, createdAt: '2026-12-07T18:00:00Z' }, fingerprint, now) ?? '', /older than 30 minutes/);
  assert.match(resetRefusal(manifest, { 'public.organizations': '2:def' }, now) ?? '', /data changed.*public\.organizations/);
});
