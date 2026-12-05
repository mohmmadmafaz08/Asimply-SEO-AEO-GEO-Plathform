// Resolves the running LOCAL Supabase stack from Docker, so `npm run dev` and `npm run dev:backend` work in any new
// terminal without SUPABASE_*_PORT overrides. Everything is read as structured data:
//   ports      `docker inspect` (JSON) of the stack's containers (label com.supabase.cli.project = config project_id)
//   keys       `supabase status -o json`, run with the detected ports so any CLI version reports the right URLs
//   migrations `psql` inside the database container, one json_agg value
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isLocalUrl } from './dev-env.mjs';

/** Container (by name prefix) → internal port → the CLI's port override variable. */
const PORTS = [
  ['supabase_kong_', '8000/tcp', 'SUPABASE_API_PORT'],
  ['supabase_db_', '5432/tcp', 'SUPABASE_DB_PORT'],
  ['supabase_studio_', '3000/tcp', 'SUPABASE_STUDIO_PORT'],
  ['supabase_inbucket_', '8025/tcp', 'SUPABASE_LOCAL_SMTP_PORT'],
  ['supabase_analytics_', '4000/tcp', 'SUPABASE_ANALYTICS_PORT'],
  ['supabase_pooler_', '6543/tcp', 'SUPABASE_DB_POOLER_PORT'],
];

export class StackError extends Error {}

/** `project_id` from supabase/config.toml. */
export function projectId(configToml) {
  const id = configToml.match(/^project_id\s*=\s*"([^"]+)"/m)?.[1];
  if (!id) throw new StackError('supabase/config.toml has no project_id.');
  return id;
}

/** Port override variables from `docker inspect` output (array of containers) for one project. */
export function portOverrides(containers, project) {
  const env = {};
  for (const [prefix, internal, variable] of PORTS) {
    const container = containers.find((c) => c.Name?.replace(/^\//, '') === `${prefix}${project}` && c.State?.Running);
    const port = container?.NetworkSettings?.Ports?.[internal]?.find((binding) => /^\d+$/.test(binding.HostPort ?? ''))?.HostPort;
    if (port) env[variable] = port;
  }
  if (!env.SUPABASE_API_PORT || !env.SUPABASE_DB_PORT) {
    throw new StackError(`The local Supabase stack "${project}" is not running. Start Docker, then \`supabase start\`.`);
  }
  return env;
}

/** Parses `supabase status -o json` (stdout may carry nothing else; a leading notice line is tolerated). */
export function parseStatusJson(stdout) {
  const start = stdout.indexOf('{');
  if (start < 0) throw new StackError('`supabase status -o json` returned no JSON.');
  return JSON.parse(stdout.slice(start, stdout.lastIndexOf('}') + 1));
}

function run(command, args, env) {
  const result = spawnSync(command, args, { encoding: 'utf8', env, maxBuffer: 16 * 1024 * 1024 });
  if (result.error) throw new StackError(`\`${command}\` is not available: ${result.error.message}`);
  return result;
}

/** The running local stack: API URL, publishable key, database container, and env with the port overrides. */
export function localStack() {
  const project = projectId(readFileSync('supabase/config.toml', 'utf8'));
  const ids = run('docker', ['ps', '-q', '--filter', `label=com.supabase.cli.project=${project}`]);
  if (ids.status !== 0) throw new StackError('Docker is not running. Start Docker Desktop, then `supabase start`.');
  const list = ids.stdout.split(/\s+/).filter(Boolean);
  if (!list.length) throw new StackError(`The local Supabase stack "${project}" is not running (\`supabase start\`).`);
  const inspect = run('docker', ['inspect', ...list]);
  if (inspect.status !== 0) throw new StackError('`docker inspect` failed for the local stack.');
  const overrides = portOverrides(JSON.parse(inspect.stdout), project);
  const env = { ...process.env, ...overrides };

  const status = run('supabase', ['status', '-o', 'json'], env);
  if (status.status !== 0) throw new StackError(`\`supabase status\` failed:\n${(status.stderr || status.stdout).trim()}`);
  const values = parseStatusJson(status.stdout);
  const apiUrl = values.API_URL;
  if (!isLocalUrl(apiUrl) || new URL(apiUrl).port !== overrides.SUPABASE_API_PORT) {
    throw new StackError(`Unexpected API URL ${apiUrl} for the local stack (Docker maps port ${overrides.SUPABASE_API_PORT}).`);
  }
  return { apiUrl, publishableKey: values.PUBLISHABLE_KEY || values.ANON_KEY, dbContainer: `supabase_db_${project}`, env };
}

/** Applied migration versions, read inside the database container (no CLI output parsing). */
export function appliedMigrations(dbContainer) {
  const sql = 'select coalesce(json_agg(version order by version), \'[]\'::json) from supabase_migrations.schema_migrations';
  const result = run('docker', ['exec', dbContainer, 'psql', '-U', 'postgres', '-d', 'postgres', '-X', '-A', '-t', '-c', sql]);
  if (result.status !== 0) throw new StackError(`Could not read the local migration history:\n${result.stderr.trim()}`);
  const versions = JSON.parse(result.stdout.trim());
  if (!Array.isArray(versions)) throw new StackError('Unexpected migration history format.');
  return versions.map(String);
}
