// Helpers for the local database safety workflow (scripts/local-db.mjs). Everything here works on the LOCAL
// Docker stack only: the active database is `postgres`; restores are proven in a separate, throwaway database.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/** Schemas whose rows are application data (the rest comes from migrations or Supabase itself). */
export const DATA_SCHEMAS = ['public', 'audit_internal'];
/** The isolated database a backup is restored into to prove it. Never the active database. */
export const CHECK_DATABASE = 'asimply_restore_check';
export const ACTIVE_DATABASE = 'postgres';
export const BACKUP_ROOT = 'backups/local';
/** A reset needs a verified backup taken this recently, with the data unchanged since. */
export const RESET_BACKUP_MAX_AGE_MS = 30 * 60 * 1000;
const BACKUP_ID = /^\d{8}T\d{6}Z(-[a-z0-9-]{1,40})?$/;

export class SafetyError extends Error {}

export function backupId(now, label) {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  if (label !== undefined && !/^[a-z0-9-]{1,40}$/.test(label)) {
    throw new SafetyError('A label may only contain a-z, 0-9 and "-" (at most 40 characters).');
  }
  return label ? `${stamp}-${label}` : stamp;
}

export function assertBackupId(id) {
  if (!BACKUP_ID.test(id ?? '')) throw new SafetyError(`"${id}" is not a backup id (see: npm run db:local -- list).`);
  return id;
}

/** SQL returning one JSON object: "<schema>.<table>" -> "<rows>:<md5 of the sorted row hashes>". */
export function fingerprintSql() {
  const schemas = DATA_SCHEMAS.map((s) => `'${s}'`).join(', ');
  const inner = `select count(*) || '':'' || md5(coalesce(string_agg(md5(x::text), '''' order by md5(x::text)), '''')) as v from %I.%I x`;
  return `select coalesce(json_object_agg(format('%s.%s', table_schema, table_name),
      (xpath('/row/v/text()', query_to_xml(format('${inner}', table_schema, table_name), false, true, '')))[1]::text
      order by table_schema, table_name), '{}'::json)
    from information_schema.tables where table_type = 'BASE TABLE' and table_schema in (${schemas})`;
}

/** Table names whose fingerprints differ between two fingerprint objects (missing tables count as different). */
export function fingerprintDifferences(expected, actual) {
  const names = new Set([...Object.keys(expected), ...Object.keys(actual)]);
  return [...names].filter((name) => expected[name] !== actual[name]).sort();
}

/** Row totals per table from a fingerprint object, for human-readable reports. */
export function rowCounts(fingerprint) {
  return Object.fromEntries(Object.entries(fingerprint).map(([name, value]) => [name, Number(value.split(':')[0])]));
}

/** Why a backup may not authorize a reset, or null when it may. */
export function resetRefusal(manifest, currentFingerprint, now) {
  if (!manifest.verification?.ok) return 'the backup has not passed an isolated restore check';
  const age = now.getTime() - Date.parse(manifest.createdAt);
  if (!(age >= 0 && age <= RESET_BACKUP_MAX_AGE_MS)) return 'the backup is older than 30 minutes; take a new one';
  const changed = fingerprintDifferences(manifest.fingerprint, currentFingerprint);
  if (changed.length) return `data changed since the backup (${changed.slice(0, 5).join(', ')}); take a new one`;
  return null;
}

export function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function docker(args, options = {}) {
  const result = spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });
  if (result.error) throw new SafetyError(`docker is not available: ${result.error.message}`);
  if (result.status !== 0) {
    throw new SafetyError(`docker ${args.slice(0, 3).join(' ')} failed:\n${(result.stderr || result.stdout).trim().slice(0, 2000)}`);
  }
  return result.stdout;
}

/** One SQL statement as the superuser, returning the single scalar value. */
export function scalar(container, database, sql) {
  return docker(['exec', container, 'psql', '-U', 'supabase_admin', '-d', database, '-X', '-A', '-t',
    '-v', 'ON_ERROR_STOP=1', '-c', sql]).trim();
}

export function fingerprint(container, database) {
  return JSON.parse(scalar(container, database, fingerprintSql()));
}
