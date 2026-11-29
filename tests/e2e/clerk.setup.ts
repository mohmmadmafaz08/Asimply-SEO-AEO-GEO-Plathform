import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { clerk, clerkSetup } from '@clerk/testing/playwright';
import { expect, test as setup } from '@playwright/test';
import { AUTH_STATE, MISSING_CREDENTIALS, signedInConfigured } from './authenticated/support';

// Clerk's supported Playwright flow: clerkSetup() obtains a Testing Token (bypasses bot
// protection), then clerk.signIn({ emailAddress }) signs the dedicated test user in with a
// server-side sign-in token. No password is used or stored.
setup.describe.configure({ mode: 'serial' });

setup('obtain a Clerk testing token', async () => {
  setup.skip(!signedInConfigured(), MISSING_CREDENTIALS);
  await clerkSetup();
});

setup('sign in the dedicated test user and save the session', async ({ page }) => {
  setup.skip(!signedInConfigured(), MISSING_CREDENTIALS);
  await page.goto('/');
  await clerk.signIn({ page, emailAddress: process.env.E2E_CLERK_USER_EMAIL ?? '' });
  await page.goto('/app');
  await expect(page).toHaveURL(/\/app\/p\/[^/]+\/|\/onboarding/, { timeout: 30_000 });
  mkdirSync(dirname(AUTH_STATE), { recursive: true });
  await page.context().storageState({ path: AUTH_STATE });
});
