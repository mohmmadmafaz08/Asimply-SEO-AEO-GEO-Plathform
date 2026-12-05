// `npm run dev`: the app on http://localhost:3000 against the fully migrated LOCAL Supabase stack.
// `npm run dev:hosted`: the app against the backend in .env.local (hosted), after the same compatibility check.
// Both refuse to start when the backend lacks the database functions the app needs, with a clear message.
import { spawn, spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { config as loadEnv } from 'dotenv';
import { localQueryArgs } from './e2e-local-stack.mjs';
import {
  clerkDomain, configuredClerkDomain, isLocalUrl, missingMigrations, missingRpcs, missingRpcsMessage, parseStatusEnv,
} from './dev-env.mjs';

const hosted = process.argv.includes('--hosted');
const fileEnv = {};
loadEnv({ path: '.env.local', processEnv: fileEnv, quiet: true });
loadEnv({ path: '.env', processEnv: fileEnv, quiet: true });

function stop(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

function localStack() {
  const status = spawnSync('supabase', ['status', '-o', 'env'], { encoding: 'utf8' });
  const values = parseStatusEnv(status.stdout ?? '');
  if (status.status !== 0 || !values.API_URL) {
    stop('The local Supabase stack is not running. Start Docker, then `supabase start` (if ports 543xx are reserved,\n'
      + 'set the SUPABASE_*_PORT overrides first: docs/testing/live-site-workflow.md, "Ports").');
  }
  if (!isLocalUrl(values.API_URL)) stop(`Refusing to use ${values.API_URL}: \`npm run dev\` runs against a local stack only.`);
  return { url: values.API_URL, key: values.PUBLISHABLE_KEY || values.ANON_KEY };
}

function checkLocalMigrations() {
  const result = spawnSync('supabase', localQueryArgs('select version from supabase_migrations.schema_migrations'),
    { encoding: 'utf8' });
  const start = result.stdout?.indexOf('{') ?? -1;
  if (result.status !== 0 || start < 0) stop('Could not read the local migration history (`supabase db query`).');
  const applied = JSON.parse(result.stdout.slice(start)).rows.map((row) => row.version);
  const missing = missingMigrations(readdirSync('supabase/migrations'), applied);
  if (missing.length) {
    stop(`The local database is missing ${missing.length} migration(s):\n  ${missing.join('\n  ')}\n`
      + 'Apply them with `supabase migration up` (or `supabase db reset` for a clean database).');
  }
}

function checkClerk() {
  const app = clerkDomain(fileEnv.VITE_CLERK_PUBLISHABLE_KEY);
  const trusted = configuredClerkDomain(readFileSync('supabase/config.toml', 'utf8'));
  if (!app) stop('VITE_CLERK_PUBLISHABLE_KEY is missing or not a Clerk publishable key (.env.local).');
  if (app !== trusted) stop(`Clerk mismatch: the app signs in with ${app}, the local stack trusts ${trusted}.`);
}

async function reachable(url) {
  try { return (await fetch(url, { signal: AbortSignal.timeout(3_000) })).ok; } catch { return false; }
}

async function main() {
  const backend = hosted ? { url: fileEnv.VITE_SUPABASE_URL, key: fileEnv.VITE_SUPABASE_PUBLISHABLE_KEY } : localStack();
  if (!backend.url || !backend.key) stop('VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY are required (.env.local).');
  const host = new URL(backend.url).host;
  if (!hosted) { checkLocalMigrations(); checkClerk(); }
  let missing;
  try { missing = await missingRpcs(backend.url, backend.key); } catch { stop(`The backend at ${host} cannot be reached.`); }
  if (missing.length) stop(missingRpcsMessage(hosted ? 'hosted' : 'local', host, missing));

  const env = { ...process.env };
  if (!hosted) {
    Object.assign(env, { VITE_SUPABASE_URL: backend.url, VITE_SUPABASE_PUBLISHABLE_KEY: backend.key, VITE_SITE_ANALYSIS: 'local' });
    const functions = await reachable(`${backend.url}/functions/v1/inngest`);
    const inngest = await reachable('http://127.0.0.1:8288');
    if (!functions || !inngest) {
      console.warn(`\nEdge Functions ${functions ? 'up' : 'NOT served'}, Inngest Dev Server ${inngest ? 'up' : 'NOT running'}:`
        + ' verification and analyses need both. Start them with `npm run dev:backend` in another terminal.\n');
    }
  }
  console.log(`Backend: ${hosted ? 'hosted' : 'local'} Supabase at ${host} (schema compatible).`);
  const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port=3000', '--host=0.0.0.0'], { stdio: 'inherit', env });
  vite.on('exit', (code) => process.exit(code ?? 0));
}

await main();
