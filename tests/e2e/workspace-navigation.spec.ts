import { expect, type Page, test } from '@playwright/test';

// Requires a Clerk test user who owns at least one verified project with saved business
// context. Set E2E_CLERK_EMAIL and E2E_CLERK_PASSWORD (never commit them).
const email = process.env.E2E_CLERK_EMAIL;
const password = process.env.E2E_CLERK_PASSWORD;

test.skip(!email || !password, 'E2E_CLERK_EMAIL and E2E_CLERK_PASSWORD are not set');

const SECTIONS = [
  'Overview', 'Website Audit', 'SEO Intelligence', 'AEO Intelligence', 'GEO Intelligence',
  'AI Visibility', 'Competitors', 'Content Intelligence', 'Action Plan', 'Reports', 'Settings',
];

async function signIn(page: Page): Promise<string> {
  await page.goto('/login');
  await page.getByLabel(/email address/i).fill(email ?? '');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Password', { exact: true }).fill(password ?? '');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/p\/[^/]+\/overview/, { timeout: 30_000 });
  const projectId = /\/app\/p\/([^/]+)\//.exec(page.url())?.[1];
  if (!projectId) throw new Error('Signed-in user did not land on a project workspace');
  return projectId;
}

async function openSection(page: Page, label: string) {
  const nav = page.getByRole('navigation', { name: 'Primary navigation' });
  if (!(await nav.isVisible())) await page.getByRole('button', { name: 'Open navigation menu' }).click();
  await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: label }).click();
}

test('a returning user lands in the workspace with all sections', async ({ page }) => {
  await signIn(page);
  if (!(await page.getByRole('navigation', { name: 'Primary navigation' }).isVisible())) {
    await page.getByRole('button', { name: 'Open navigation menu' }).click();
  }
  const links = page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link');
  await expect(links).toHaveText(SECTIONS);
  await expect(page.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByText('Demo data')).toHaveCount(0);
});

test('sections, breadcrumbs and the back button stay in sync', async ({ page }) => {
  const projectId = await signIn(page);
  await openSection(page, 'Website Audit');
  await expect(page).toHaveURL(`/app/p/${projectId}/audit`);
  await expect(page.getByRole('heading', { name: 'Website Audit', level: 1 })).toBeVisible();
  await expect(page.getByText('Not available yet')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Website Audit');

  await page.goBack();
  await expect(page).toHaveURL(`/app/p/${projectId}/overview`);
  await page.goForward();
  await expect(page).toHaveURL(`/app/p/${projectId}/audit`);
});

test('deep links and refresh restore the project and settings tab', async ({ page }) => {
  const projectId = await signIn(page);
  await page.goto(`/app/p/${projectId}/settings/business-context`);
  await expect(page.getByRole('heading', { name: 'Business context' })).toBeVisible();
  await expect(page.getByLabel('Industry')).not.toHaveValue('', { timeout: 15_000 });
  await page.reload();
  await expect(page).toHaveURL(`/app/p/${projectId}/settings/business-context`);
  await expect(page.getByLabel('Industry')).not.toHaveValue('', { timeout: 15_000 });

  await page.getByRole('link', { name: 'Audit log' }).click();
  await expect(page).toHaveURL(`/app/p/${projectId}/settings/audit-log`);
  await page.goBack();
  await expect(page).toHaveURL(`/app/p/${projectId}/settings/business-context`);
});

test('legacy URLs redirect into the project workspace', async ({ page }) => {
  const projectId = await signIn(page);
  await page.goto('/app/team');
  await expect(page).toHaveURL(`/app/p/${projectId}/settings/team`);
  await page.goto('/app/autopilot');
  await expect(page).toHaveURL(`/app/p/${projectId}/action-plan`);
});

test('a project the user cannot access is not shown', async ({ page }) => {
  await signIn(page);
  await page.goto('/app/p/00000000-0000-4000-8000-000000000000/overview');
  await expect(page.getByText('Website project not available')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toHaveCount(0);
});

// Requires the test user's project to have at least one succeeded analysis run.
async function expectCompletedAnalysis(page: Page) {
  const progress = page.getByRole('list', { name: 'Analysis progress' });
  await expect(page.getByText('Analysis completed successfully')).toBeVisible({ timeout: 20_000 });
  await expect(progress.locator('li[data-state="done"]')).toHaveCount(5);
  await expect(progress.locator('li[data-state="current"], li[data-state="pending"]')).toHaveCount(0);
  await expect(page.getByText('Pages analysed')).toBeVisible();
  await expect(page.getByText('Issues detected')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Run again' })).toBeVisible();
}

test('a completed analysis shows all stages done after refresh, navigation and sign-in again', async ({ page }) => {
  const projectId = await signIn(page);
  await expectCompletedAnalysis(page);

  await page.reload();
  await expectCompletedAnalysis(page);

  await openSection(page, 'Competitors');
  await expect(page).toHaveURL(`/app/p/${projectId}/competitors`);
  await openSection(page, 'Overview');
  await expectCompletedAnalysis(page);

  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login/);
  await signIn(page);
  await expectCompletedAnalysis(page);
});

test('completed onboarding is not shown again', async ({ page }) => {
  const projectId = await signIn(page);
  await page.goto(`/onboarding?project=${projectId}`);
  await expect(page).toHaveURL(`/app/p/${projectId}/overview`);
});
