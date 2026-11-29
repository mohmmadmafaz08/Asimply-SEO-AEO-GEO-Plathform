import { defineConfig, devices } from '@playwright/test';
import { config as loadEnv } from 'dotenv';

// Credentials for the dedicated Clerk test user live only in .env.e2e.local (git-ignored by
// `.env*`) or in CI secrets. See docs/testing/authenticated-e2e.md.
loadEnv({ path: '.env.e2e.local', quiet: true });
process.env.CLERK_PUBLISHABLE_KEY ??= process.env.VITE_CLERK_PUBLISHABLE_KEY;

const PORT = 4173;
export const AUTH_STATE = 'playwright/.clerk/user.json';

const signedIn = { storageState: AUTH_STATE };

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    // Signed-out checks and the layout harness: no Clerk session.
    { name: 'desktop', testMatch: /public\/.*\.spec\.ts/, use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', testMatch: /public\/.*\.spec\.ts/, use: { ...devices['Pixel 7'] } },

    // Signs the dedicated test user in once (Clerk testing token + sign-in token) and saves the session.
    { name: 'clerk-setup', testMatch: /clerk\.setup\.ts/ },

    // Signed-in checks in the complete authenticated workspace.
    { name: 'signed-in-desktop', testMatch: /authenticated\/.*\.spec\.ts/, dependencies: ['clerk-setup'], use: { ...devices['Desktop Chrome'], ...signedIn } },
    { name: 'signed-in-tablet', testMatch: /authenticated\/.*\.spec\.ts/, dependencies: ['clerk-setup'], use: { ...devices['iPad Mini'], ...signedIn } },
    { name: 'signed-in-mobile', testMatch: /authenticated\/.*\.spec\.ts/, dependencies: ['clerk-setup'], use: { ...devices['Pixel 7'], ...signedIn } },
  ],
  webServer: {
    // The Vite dev server reads VITE_* settings from .env.local, like `npm run dev`.
    command: `npx vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
