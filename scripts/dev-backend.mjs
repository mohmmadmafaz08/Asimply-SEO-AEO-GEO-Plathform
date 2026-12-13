// `npm run dev:backend`: Edge Functions (`supabase functions serve`) and the Inngest Dev Server for the LOCAL stack,
// then registers the worker. Secrets (FIRECRAWL_API_KEY, optional FIRECRAWL_API_URL) come from
// supabase/functions/.env (git-ignored) or `-- --env-file <path>`; Inngest, Clerk and the local full-site switch are
// derived here so they always match the running stack and the app's Clerk instance.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { config as loadEnv, parse } from 'dotenv';
import { clerkDomain, configuredClerkDomain, functionsEnv } from './dev-env.mjs';
import { localStack, StackError } from './dev-stack.mjs';

const INNGEST_CLI = 'inngest-cli@1.53.0';

function stop(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

let stack;
try {
  stack = localStack();
} catch (error) {
  if (error instanceof StackError) stop(error.message);
  throw error;
}
const { apiUrl } = stack;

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
// --wordpress-local: the local WordPress test sites (tests/wordpress, docs/testing/wordpress-local.md) over plain HTTP.
const wordpressLocal = process.argv.includes('--wordpress-local');
if (wordpressLocal) console.warn('WORDPRESS_LOCAL_TEST=local: WordPress connections may use plain HTTP and private Docker addresses.');
writeFileSync(envFile, Object.entries(functionsEnv(base, { apiUrl, clerk, wordpressLocal })).map(([k, v]) => `${k}=${v}`).join('\n'),
  { mode: 0o600 });

const children = [
  spawn('supabase', ['functions', 'serve', '--env-file', envFile], { stdio: 'inherit', env: stack.env }),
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
