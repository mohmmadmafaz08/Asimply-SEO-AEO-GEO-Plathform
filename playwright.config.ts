import { execFileSync } from 'node:child_process';
import { defineConfig, devices } from '@playwright/test';
import { config as loadEnv } from 'dotenv';

// Credentials for the dedicated Clerk test user live only in .env.e2e.local (git-ignored by
// `.env*`) or in CI secrets. See docs/testing/authenticated-e2e.md.
loadEnv({ path: '.env.e2e.local', quiet: true });
// The app's public Clerk key (VITE_CLERK_PUBLISHABLE_KEY in .env.local) is the default.
loadEnv({ path: '.env.local', quiet: true });
process.env.CLERK_PUBLISHABLE_KEY ??= process.env.VITE_CLERK_PUBLISHABLE_KEY;

const PORT = 4173;

// E2E runs against the local Supabase stack only (ADR 0004), never the hosted project.
// API_URL and PUBLISHABLE_KEY are the stack's fixed local development values.
// Playwright evaluates this file in the runner and again in every worker. Only the runner
// asks the CLI (parallel `supabase status` calls fail intermittently); workers inherit the
// values through the environment.
function localSupabase(): { VITE_SUPABASE_URL: string; VITE_SUPABASE_PUBLISHABLE_KEY: string } {
  const inherited = { url: process.env.E2E_LOCAL_SUPABASE_URL, key: process.env.E2E_LOCAL_SUPABASE_KEY };
  if (inherited.url && inherited.key) return { VITE_SUPABASE_URL: inherited.url, VITE_SUPABASE_PUBLISHABLE_KEY: inherited.key };
  let output = '';
  try {
    output = execFileSync('supabase', ['status', '-o', 'env'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    throw new Error('E2E needs the local Supabase stack. Start Docker Desktop, then run: supabase start');
  }
  const value = (name: string) => output.match(new RegExp(`^${name}="?([^"\\r\\n]+)"?`, 'm'))?.[1] ?? '';
  const url = value('API_URL');
  const key = value('PUBLISHABLE_KEY') || value('ANON_KEY');
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url) || !key) {
    throw new Error('Could not read the local Supabase API URL and publishable key from `supabase status`.');
  }
  process.env.E2E_LOCAL_SUPABASE_URL = url;
  process.env.E2E_LOCAL_SUPABASE_KEY = key;
  return { VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: key };
}
export const AUTH_STATE = 'playwright/.clerk/user.json';

const signedIn = { storageState: AUTH_STATE };
// Signed-in screens load in dependent steps (workspace, runs, selected run, then its results),
// which can take longer than the 5 s default to settle.
const signedInExpect = { timeout: 10_000 };
// Tablet uses Chromium with the iPad Mini viewport, touch and user agent: only Chromium is
// installed, and these checks cover layout and behaviour, not Safari-specific rendering.

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  // Local runs share one machine with the Docker Supabase stack. Measured 2026-11-30 (12 CPUs,
  // 7.4 GB RAM): with the default 6 workers, PostgREST requests that take 30-100 ms alone took
  // 2-3 s and dependent screens missed their expectations; with 3 workers two full runs passed
  // 92/92 and finished faster. Timeouts and retries are unchanged.
  workers: process.env.CI ? undefined : 3,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    // Signed-out checks: no Clerk session.
    { name: 'desktop', testMatch: /public\/.*\.spec\.ts/, use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', testMatch: /public\/.*\.spec\.ts/, use: { ...devices['Pixel 7'] } },
    // Layout harness: sets desktop, tablet and mobile viewports itself, so it runs once.
    { name: 'layout', testMatch: /layout\/.*\.spec\.ts/, use: { ...devices['Desktop Chrome'] } },

    // Signs the dedicated test user in once (Clerk testing token + sign-in token) and saves the session.
    { name: 'clerk-setup', testMatch: /clerk\.setup\.ts/ },

    // Signed-in checks in the complete authenticated workspace.
    { name: 'signed-in-desktop', testMatch: /authenticated\/.*\.spec\.ts/, dependencies: ['clerk-setup'], expect: signedInExpect, use: { ...devices['Desktop Chrome'], ...signedIn } },
    { name: 'signed-in-tablet', testMatch: /authenticated\/.*\.spec\.ts/, dependencies: ['clerk-setup'], expect: signedInExpect, use: { ...devices['iPad Mini'], browserName: 'chromium', ...signedIn } },
    { name: 'signed-in-mobile', testMatch: /authenticated\/.*\.spec\.ts/, dependencies: ['clerk-setup'], expect: signedInExpect, use: { ...devices['Pixel 7'], ...signedIn } },
    // M4.9 live workflow: only with LIVE_SITE_WORKFLOW=1 (real Firecrawl credits; docs/testing/live-site-workflow.md).
    ...(process.env.LIVE_SITE_WORKFLOW === '1'
      ? [{ name: 'live', testMatch: /live\/site-workflow\.spec\.ts/, dependencies: ['clerk-setup'], expect: signedInExpect, use: { ...devices['Desktop Chrome'], ...signedIn } }]
      : []),
    // M6 WordPress workflow: only with WORDPRESS_WORKFLOW=1 (local WordPress test sites; docs/testing/wordpress-local.md).
    ...(process.env.WORDPRESS_WORKFLOW === '1'
      ? [{ name: 'wordpress', testMatch: /live\/wordpress-workflow\.spec\.ts/, dependencies: ['clerk-setup'], expect: signedInExpect,
        use: { ...devices['Desktop Chrome'], ...signedIn } }]
      : []),
    // M7 monitoring workflow: only with MONITORING_WORKFLOW=1 (synthetic seed; docs/testing/monitoring-local.md).
    ...(process.env.MONITORING_WORKFLOW === '1'
      ? [{ name: 'monitoring', testMatch: /live\/monitoring-workflow\.spec\.ts/, dependencies: ['clerk-setup'], expect: signedInExpect,
        use: { ...devices['Desktop Chrome'], ...signedIn } }]
      : []),
    // M8 algorithm-update workflow: only with UPDATES_WORKFLOW=1 (synthetic seed; docs/testing/algorithm-updates-local.md).
    ...(process.env.UPDATES_WORKFLOW === '1'
      ? [{ name: 'updates', testMatch: /live\/updates-workflow\.spec\.ts/, dependencies: ['clerk-setup'], expect: signedInExpect,
        use: { ...devices['Desktop Chrome'], ...signedIn } }]
      : []),
    // M9 competitor workflow: only with COMPETITORS_WORKFLOW=1 (synthetic seed; docs/testing/competitors-local.md).
    ...(process.env.COMPETITORS_WORKFLOW === '1'
      ? [{ name: 'competitors', testMatch: /live\/competitors-workflow\.spec\.ts/, dependencies: ['clerk-setup'], expect: signedInExpect,
        use: { ...devices['Desktop Chrome'], ...signedIn } }]
      : []),
  ],
  webServer: {
    // Tests run against the production build (what users get), served by `vite preview`.
    // The dev server's unbundled modules made parallel signed-in runs slow and timing-sensitive.
    // Supabase settings point the build at the local stack; process variables take precedence
    // over .env.local in Vite. Never reuse a server, which may have been built for another backend.
    command: `npx vite build && npx vite preview --port ${PORT} --strictPort`,
    env: { ...(process.env as Record<string, string>), ...localSupabase() },
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
