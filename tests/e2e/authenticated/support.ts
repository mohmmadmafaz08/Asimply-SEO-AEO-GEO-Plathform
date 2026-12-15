import { existsSync } from 'node:fs';
import { expect, type Locator, type Page, type Route, test } from '@playwright/test';
import { AI_READS, aiReadAnswer } from './ai-routes';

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

const READ_ONLY_RPC = new RegExp('^/rest/v1/rpc/(audit_(run_overview|finding_facets|findings|finding|finding_pages|pages|page|link_targets|link_referrers|history|compare)'
  + '|seo_(status|performance|keyword_ideas|rows|query|pages|page|candidates|saved_keywords_list|recommendation_list|recommendation'
  + '|monitoring_status|events|event|monitored|search_updates|search_update)'
  + '|competitor_(overview|report|site|change_list|context))$');

/**
 * Skips signed-in specs only when credentials are not configured, and makes every test
 * read-only: any write to the database or any analysis/verification call fails the test.
 * The saved session is checked at run time, not collection time: the clerk-setup project
 * writes it after collection, and a missing session with credentials set is a failure.
 */
export function useSignedInWorkspace() {
  test.skip(!signedInConfigured(), MISSING_CREDENTIALS);
  const violations: string[] = [];

  test.beforeEach(async ({ page }) => {
    expect(existsSync(AUTH_STATE), `no saved session at ${AUTH_STATE}: the clerk-setup project did not sign in`).toBe(true);
    violations.length = 0;
    await page.route('**/rest/v1/**', (route: Route) => {
      const method = route.request().method();
      if (method === 'GET' || method === 'HEAD') return route.fallback();
      // The audit read functions (M4.6) are called with POST but only read (declared STABLE, no writes).
      // Only these names are allowed; any other POST is still a violation.
      if (method === 'POST' && READ_ONLY_RPC.test(new URL(route.request().url()).pathname)) return route.fallback();
      violations.push(`${method} ${new URL(route.request().url()).pathname}`);
      return route.abort();
    });
    await page.route(/\/functions\/v1\/(start-analysis|create-verification|verify-site)/, (route: Route) => {
      violations.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
      return route.abort();
    });
    // Search Console: only the read-only configuration check may reach the local function.
    await page.route('**/functions/v1/search-console', (route: Route) => {
      const request = route.request();
      if (request.method() === 'OPTIONS') return route.fallback();
      const action = (request.postDataJSON() as { action?: string } | null)?.action;
      if (action === 'config') return route.fallback();
      violations.push(`search-console ${String(action)}`);
      return route.abort();
    });
    // AI: never reaches the local function or the AI provider. Read actions get the answer of a server where AI is not
    // configured (deterministic, no backend needed); generating, asking or any write is a violation. Specs about AI
    // register their own fixtures (ai-routes.ts), which take precedence.
    await page.route('**/functions/v1/seo-ai', (route: Route) => {
      const request = route.request();
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
      const action = String(body.action);
      if (AI_READS.has(action)) {
        return route.fulfill({ status: 200, contentType: 'application/json', headers: cors,
          body: JSON.stringify(aiReadAnswer(action, body, 'disabled')) });
      }
      violations.push(`seo-ai ${action}`);
      return route.abort();
    });
    // Competitors: the status check gets the answer of a server that may not read websites; adding, analysing or any other
    // action is a violation.
    await page.route('**/functions/v1/competitors', (route: Route) => {
      const request = route.request();
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const action = String((request.postDataJSON() as { action?: string } | null)?.action);
      if (action === 'status') {
        return route.fulfill({ status: 200, contentType: 'application/json', headers: cors,
          body: JSON.stringify({ success: true, enabled: false, verified: true }) });
      }
      violations.push(`competitors ${action}`);
      return route.abort();
    });
  });

  test.afterEach(() => {
    expect(violations, 'signed-in E2E must not write data or start analyses').toEqual([]);
  });
}

/**
 * Returns the primary navigation, opening the mobile menu when the sidebar is collapsed.
 * Waits for the workspace to render first: an immediate isVisible() check races page load.
 */
export async function primaryNavigation(page: Page): Promise<Locator> {
  const nav = page.getByRole('navigation', { name: 'Primary navigation' });
  const menuButton = page.getByRole('button', { name: 'Open navigation menu' });
  await expect(nav.or(menuButton).first()).toBeVisible({ timeout: 15_000 });
  if (!(await nav.isVisible())) await menuButton.click();
  await expect(nav).toBeVisible();
  return nav;
}

export async function openSection(page: Page, label: string) {
  await (await primaryNavigation(page)).getByRole('link', { name: label, exact: true }).click();
}

export async function expectNoPageOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${label} overflows the page by ${overflow}px`).toBeLessThanOrEqual(1);
}
