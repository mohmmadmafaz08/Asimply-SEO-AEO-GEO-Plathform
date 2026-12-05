// `npm run dev:backend`: Edge Functions (`supabase functions serve`) and the Inngest Dev Server for the LOCAL stack,
// then registers the worker. Secrets (FIRECRAWL_API_KEY, optional FIRECRAWL_API_URL) come from
// supabase/functions/.env (git-ignored) or `-- --env-file <path>`; Inngest, Clerk and the local full-site switch are
// derived here so they always match the running stack and the app's Clerk instance.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { config as loadEnv, parse } from 'dotenv';
import { clerkDomain, configuredClerkDomain, functionsEnv, isLocalUrl, parseStatusEnv } from './dev-env.mjs';

const INNGEST_CLI = 'inngest-cli@1.53.0';

function stop(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

const status = spawnSync('supabase', ['status', '-o', 'env'], { encoding: 'utf8' });
const apiUrl = parseStatusEnv(status.stdout ?? '').API_URL;
if (status.status !== 0 || !apiUrl) stop('The local Supabase stack is not running (`supabase start`).');
if (!isLocalUrl(apiUrl)) stop(`Refusing to serve functions for ${apiUrl}: local stack only.`);

const appEnv = {};
loadEnv({ path: '.env.local', processEnv: appEnv, quiet: true });
const clerk = clerkDomain(appEnv.VITE_CLERK_PUBLISHABLE_KEY);
if (!clerk || clerk !== configuredClerkDomain(readFileSync('supabase/config.toml', 'utf8'))) {
  stop('The Clerk instance in .env.local does not match [auth.third_party.clerk] in supabase/config.toml.');
}

const flag = process.argv.indexOf('--env-file');
const baseFile = flag > 0 ? process.argv[flag + 1] : 'supabase/functions/.env';
const base = existsSync(baseFile) ? parse(readFileSync(baseFile)) : {};
if (!base.FIRECRAWL_API_KEY) console.warn(`No FIRECRAWL_API_KEY in ${baseFile}: analyses will report "not configured".`);
if (base.FIRECRAWL_API_KEY && !base.FIRECRAWL_API_URL) console.warn('Analyses use the REAL Firecrawl API and spend credits.');

const dir = mkdtempSync(join(tmpdir(), 'asimply-functions-'));
const envFile = join(dir, 'functions.env');
writeFileSync(envFile, Object.entries(functionsEnv(base, { apiUrl, clerk })).map(([k, v]) => `${k}=${v}`).join('\n'),
  { mode: 0o600 });

const children = [
  spawn('supabase', ['functions', 'serve', '--env-file', envFile], { stdio: 'inherit' }),
  // One command string (npx is a .cmd on Windows); apiUrl was validated as a local http URL above.
  spawn(`npx --yes ${INNGEST_CLI} dev -u ${apiUrl}/functions/v1/inngest --no-discovery`, { stdio: 'inherit', shell: true }),
];
function shutdown(code = 0) {
  for (const child of children) child.kill();
  rmSync(dir, { recursive: true, force: true });
  process.exit(code);
}
process.on('SIGINT', () => shutdown());
for (const child of children) child.on('exit', (code) => shutdown(code ?? 1));

for (let attempt = 0; attempt < 60; attempt += 1) {
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  try {
    const response = await fetch(`${apiUrl}/functions/v1/inngest`, { method: 'PUT' });
    if (response.ok) {
      console.log(`\nEdge Functions and Inngest ready (worker registered at ${apiUrl}/functions/v1/inngest).\n`);
      break;
    }
  } catch { /* not up yet */ }
}
