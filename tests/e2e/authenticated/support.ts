import { existsSync } from 'node:fs';
import { expect, type Page, type Route, test } from '@playwright/test';

export const AUTH_STATE = 'playwright/.clerk/user.json';

export const MISSING_CREDENTIALS =
  'Signed-in E2E is not configured: set CLERK_SECRET_KEY, E2E_CLERK_USER_EMAIL and E2E_PROJECT_ID in .env.e2e.local (see docs/testing/authenticated-e2e.md)';

export function signedInConfigured(): boolean {
  return Boolean(
    process.env.CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY &&
    process.env.E2E_CLERK_USER_EMAIL && process.env.E2E_PROJECT_ID,
  );
}

/** The project (with at least two succeeded analyses) the test user can read. */
export function projectId(): string {
  return process.env.E2E_PROJECT_ID ?? '';
}

/**
 * Skips signed-in specs unless credentials and a saved session exist, and makes every test
 * read-only: any write to the database or any analysis/verification call fails the test.
 */
export function useSignedInWorkspace() {
  test.skip(!signedInConfigured() || !existsSync(AUTH_STATE), MISSING_CREDENTIALS);
  const violations: string[] = [];

  test.beforeEach(async ({ page }) => {
    violations.length = 0;
    await page.route('**/rest/v1/**', (route: Route) => {
      const method = route.request().method();
      if (method === 'GET' || method === 'HEAD') return route.fallback();
      violations.push(`${method} ${new URL(route.request().url()).pathname}`);
      return route.abort();
    });
    await page.route(/\/functions\/v1\/(start-analysis|create-verification|verify-site)/, (route: Route) => {
      violations.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
      return route.abort();
    });
  });

  test.afterEach(() => {
    expect(violations, 'signed-in E2E must not write data or start analyses').toEqual([]);
  });
}

export async function openSection(page: Page, label: string) {
  const nav = page.getByRole('navigation', { name: 'Primary navigation' });
  if (!(await nav.isVisible())) await page.getByRole('button', { name: 'Open navigation menu' }).click();
  await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: label, exact: true }).click();
}

export async function expectNoPageOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${label} overflows the page by ${overflow}px`).toBeLessThanOrEqual(1);
}
