#!/usr/bin/env node
// Local database safety workflow (CLAUDE.md "Data protection"). LOCAL stack only.
//
//   npm run db:local -- backup [--label <name>]     full dump + isolated restore check
//   npm run db:local -- verify <id>                 restore <id> into a throwaway database and compare
//   npm run db:local -- rehearse <id>               run the restore procedure against the throwaway database
//   npm run db:local -- list
//   npm run db:local -- restore <id> --confirm-replace-local-data [--allow-schema-change]
//   npm run db:local -- reset --backup <id> --user-approved [--then-restore]
//
// Backups live in backups/local/<id>/ (git-ignored; they hold real data, keep them on this machine).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { appliedMigrations, localStack } from './dev-stack.mjs';
import {
  ACTIVE_DATABASE, BACKUP_ROOT, CHECK_DATABASE, DATA_SCHEMAS, SafetyError, assertBackupId, backupId, docker,
  fingerprint, fingerprintDifferences, resetRefusal, rowCounts, scalar, sha256File,
} from './local-db-lib.mjs';

const manifestPath = (id) => join(BACKUP_ROOT, id, 'manifest.json');
const dumpPath = (id) => join(BACKUP_ROOT, id, 'db.dump');

function readManifest(id) {
  assertBackupId(id);
  if (!existsSync(manifestPath(id))) throw new SafetyError(`Backup ${id} not found in ${BACKUP_ROOT}.`);
  const manifest = JSON.parse(readFileSync(manifestPath(id), 'utf8'));
  if (sha256File(dumpPath(id)) !== manifest.sha256) throw new SafetyError(`Backup ${id}: db.dump does not match its checksum.`);
  return manifest;
}

const writeManifest = (manifest) => writeFileSync(manifestPath(manifest.id), `${JSON.stringify(manifest, null, 2)}\n`);

function backup(stack, label) {
  const id = backupId(new Date(), label);
  mkdirSync(join(BACKUP_ROOT, id), { recursive: true });
  const migrations = appliedMigrations(stack.dbContainer);
  const before = fingerprint(stack.dbContainer, ACTIVE_DATABASE);
  const remote = `/tmp/asimply-backup-${id}.dump`;
  docker(['exec', stack.dbContainer, 'pg_dump', '-U', 'supabase_admin', '-d', ACTIVE_DATABASE, '-Fc', '-f', remote]);
  docker(['cp', `${stack.dbContainer}:${remote}`, dumpPath(id)]);
  docker(['exec', stack.dbContainer, 'rm', '-f', remote]);
  if (JSON.stringify(fingerprint(stack.dbContainer, ACTIVE_DATABASE)) !== JSON.stringify(before)) {
    throw new SafetyError('Data changed while the backup ran (a job was writing). Stop background work and retry.');
  }
  const manifest = { id, createdAt: new Date().toISOString(), container: stack.dbContainer, migrations,
    sha256: sha256File(dumpPath(id)), fingerprint: before, verification: null };
  writeManifest(manifest);
  console.log(`✓ Backup ${id} written to ${join(BACKUP_ROOT, id)}`);
  return verify(stack, id);
}

/** Restores a backup into the throwaway CHECK_DATABASE and compares every data table. Never touches postgres. */
function verify(stack, id, { keep = false } = {}) {
  const manifest = readManifest(id);
  const remote = `/tmp/asimply-verify-${id}.dump`;
  docker(['cp', dumpPath(id), `${stack.dbContainer}:${remote}`]);
  try {
    scalar(stack.dbContainer, ACTIVE_DATABASE, `drop database if exists ${CHECK_DATABASE}`);
    scalar(stack.dbContainer, ACTIVE_DATABASE, `create database ${CHECK_DATABASE}`);
    docker(['exec', stack.dbContainer, 'pg_restore', '-U', 'supabase_admin', '-d', CHECK_DATABASE, '--exit-on-error', remote]);
    const restored = fingerprint(stack.dbContainer, CHECK_DATABASE);
    const differences = fingerprintDifferences(manifest.fingerprint, restored);
    manifest.verification = { at: new Date().toISOString(), ok: differences.length === 0, differences };
    writeManifest(manifest);
    if (differences.length) throw new SafetyError(`Backup ${id} did NOT restore identically: ${differences.join(', ')}`);
    const counts = rowCounts(restored);
    const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
    console.log(`✓ Backup ${id} restored in isolation (${CHECK_DATABASE}): ${Object.keys(counts).length} tables, ${total} rows identical.`);
    return manifest;
  } finally {
    if (!keep) scalar(stack.dbContainer, ACTIVE_DATABASE, `drop database if exists ${CHECK_DATABASE}`);
    docker(['exec', stack.dbContainer, 'rm', '-f', remote]);
  }
}

function list() {
  if (!existsSync(BACKUP_ROOT)) return console.log('No backups yet: npm run db:local -- backup');
  for (const id of readdirSync(BACKUP_ROOT).sort()) {
    if (!existsSync(manifestPath(id))) continue;
    const m = JSON.parse(readFileSync(manifestPath(id), 'utf8'));
    const counts = rowCounts(m.fingerprint);
    const state = m.verification?.ok ? 'verified' : 'NOT verified';
    console.log(`${id}  ${state}  migrations ${m.migrations.at(-1)}  orgs ${counts['public.organizations'] ?? 0}  projects ${counts['public.projects'] ?? 0}  runs ${counts['public.analysis_runs'] ?? 0}`);
  }
}

/** In one transaction: empties every data table of `database` and loads the backup's rows (schema untouched). */
function replaceData(container, database, id) {
  const remote = `/tmp/asimply-restore-${id}`;
  docker(['cp', dumpPath(id), `${container}:${remote}.dump`]);
  try {
    const schemaArgs = DATA_SCHEMAS.flatMap((schema) => ['-n', schema]);
    docker(['exec', container, 'pg_restore', '--data-only', '--disable-triggers', ...schemaArgs, '-f', `${remote}.sql`, `${remote}.dump`]);
    const tables = scalar(container, database, `select string_agg(format('%I.%I', table_schema, table_name), ', ')
      from information_schema.tables where table_type = 'BASE TABLE' and table_schema in (${DATA_SCHEMAS.map((s) => `'${s}'`).join(', ')})`);
    const wrapper = `\\set ON_ERROR_STOP 1\nbegin;\ntruncate ${tables} cascade;\n\\i ${remote}.sql\ncommit;\n`;
    docker(['exec', '-i', container, 'psql', '-U', 'supabase_admin', '-d', database, '-X', '-q'], { input: wrapper });
  } finally {
    docker(['exec', container, 'rm', '-f', `${remote}.dump`, `${remote}.sql`]);
  }
}

/** Runs the exact restore procedure against the throwaway database: full restore, add a stray row, replace, compare. */
function rehearse(stack, id) {
  const manifest = verify(stack, id, { keep: true });
  try {
    scalar(stack.dbContainer, CHECK_DATABASE, `insert into public.organizations (name, company_type, created_by)
      values ('restore rehearsal stray row', 'SMB', 'restore_rehearsal')`);
    replaceData(stack.dbContainer, CHECK_DATABASE, id);
    const differences = fingerprintDifferences(manifest.fingerprint, fingerprint(stack.dbContainer, CHECK_DATABASE));
    if (differences.length) throw new SafetyError(`Restore rehearsal differs in: ${differences.join(', ')}`);
    console.log(`✓ Restore procedure rehearsed in ${CHECK_DATABASE}: stray row removed, all tables identical to backup ${id}.`);
  } finally {
    scalar(stack.dbContainer, ACTIVE_DATABASE, `drop database if exists ${CHECK_DATABASE}`);
  }
}

/** Replaces the application data in the active database with a backup's. Takes a verified backup first. */
function restore(stack, id, allowSchemaChange) {
  const manifest = readManifest(id);
  if (!manifest.verification?.ok) throw new SafetyError(`Backup ${id} has not passed verification: npm run db:local -- verify ${id}`);
  const current = appliedMigrations(stack.dbContainer);
  const sameSchema = JSON.stringify(current) === JSON.stringify(manifest.migrations);
  if (!sameSchema && !allowSchemaChange) {
    throw new SafetyError(`Backup ${id} was taken at migration ${manifest.migrations.at(-1)}; the database is at ${current.at(-1)}. Add --allow-schema-change to restore anyway.`);
  }
  const safety = backup(stack, 'pre-restore');
  replaceData(stack.dbContainer, ACTIVE_DATABASE, id);
  const after = fingerprint(stack.dbContainer, ACTIVE_DATABASE);
  const compare = sameSchema ? fingerprintDifferences(manifest.fingerprint, after)
    : fingerprintDifferences(rowCounts(manifest.fingerprint), rowCounts(after));
  if (compare.length) throw new SafetyError(`Restore finished but differs in: ${compare.join(', ')}. Previous data: backup ${safety.id}.`);
  console.log(`✓ Restored backup ${id} into the local database (${sameSchema ? 'identical rows' : 'identical row counts; schema changed'}). Previous data: backup ${safety.id}.`);
}

function reset(stack, id, thenRestore) {
  const manifest = readManifest(id);
  const refusal = resetRefusal(manifest, fingerprint(stack.dbContainer, ACTIVE_DATABASE), new Date());
  if (refusal) throw new SafetyError(`Reset refused: ${refusal}.`);
  console.log(`Resetting the LOCAL database (verified backup ${id} covers the current data)…`);
  const result = spawnSync('supabase', ['db', 'reset', '--local'], { stdio: 'inherit', env: stack.env, shell: process.platform === 'win32' });
  if (result.status !== 0) throw new SafetyError(`supabase db reset failed. Restore with: npm run db:local -- restore ${id} --confirm-replace-local-data --allow-schema-change`);
  if (thenRestore) restore(localStack(), id, true);
  else console.log(`✓ Reset done. Restore the data with: npm run db:local -- restore ${id} --confirm-replace-local-data --allow-schema-change`);
}

const [command, ...rest] = process.argv.slice(2);
const flag = (name) => rest.includes(name);
const value = (name) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : undefined; };
try {
  if (command === 'list') list();
  else if (command === 'backup') backup(localStack(), value('--label'));
  else if (command === 'verify') verify(localStack(), assertBackupId(rest[0]));
  else if (command === 'rehearse') rehearse(localStack(), assertBackupId(rest[0]));
  else if (command === 'restore') {
    if (!flag('--confirm-replace-local-data')) throw new SafetyError('restore replaces ALL local application data: add --confirm-replace-local-data.');
    restore(localStack(), assertBackupId(rest[0]), flag('--allow-schema-change'));
  } else if (command === 'reset') {
    if (!flag('--user-approved')) throw new SafetyError('reset needs the user\'s explicit approval: add --user-approved only after they gave it.');
    reset(localStack(), assertBackupId(value('--backup')), flag('--then-restore'));
  } else throw new SafetyError('Usage: npm run db:local -- backup | verify <id> | rehearse <id> | list | restore <id> --confirm-replace-local-data | reset --backup <id> --user-approved');
} catch (error) {
  console.error(`✗ ${error.message}`);
  process.exit(1);
}
