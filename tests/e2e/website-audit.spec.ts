import { expect, type Page, test } from '@playwright/test';

// Signed-in Website Audit checks. Requires E2E_CLERK_EMAIL / E2E_CLERK_PASSWORD for a test
// user whose project has at least two succeeded analysis runs. Uses that project's real,
// persisted results; nothing is created or modified, and no analysis is started.
const email = process.env.E2E_CLERK_EMAIL;
const password = process.env.E2E_CLERK_PASSWORD;

test.skip(!email || !password, 'E2E_CLERK_EMAIL and E2E_CLERK_PASSWORD are not set');

async function signIn(page: Page): Promise<string> {
  await page.goto('/login');
  await page.getByLabel(/email address/i).fill(email ?? '');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Password', { exact: true }).fill(password ?? '');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/p\/[^/]+\/overview/, { timeout: 30_000 });
  return /\/app\/p\/([^/]+)\//.exec(page.url())?.[1] ?? '';
}

test('Website Audit shows the latest successful analysis, survives refresh and links back to Overview', async ({ page }) => {
  const projectId = await signIn(page);
  await page.getByRole('link', { name: 'View Website Audit' }).click();
  await expect(page).toHaveURL(`/app/p/${projectId}/audit`);
  await expect(page.getByRole('heading', { name: 'Website Audit', level: 1 })).toBeVisible();
  await expect(page.getByText('Homepage only (other pages are not crawled yet)')).toBeVisible();
  const metrics = page.getByRole('definition').filter({ hasText: /^\d+$/ });
  await expect(metrics.first()).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Website Audit', level: 1 })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Findings by severity' }).or(
    page.getByText('No issues were detected by the implemented homepage checks.'),
  )).toBeVisible();

  await page.goto(`/app/p/${projectId}/overview`);
  await expect(page.getByText('Analysis completed successfully')).toBeVisible();
});

test('the analysed homepage can be inspected: metadata, headings and link counts', async ({ page }) => {
  const projectId = await signIn(page);
  await page.goto(`/app/p/${projectId}/audit/pages`);
  await page.getByRole('link', { name: /^Inspect/ }).first().click();
  await expect(page).toHaveURL(/[?&]page=/);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Page details')).toBeVisible();
  await expect(dialog.getByText(/\d+ characters/).first()).toBeVisible();
  await expect(dialog.getByRole('list', { name: 'Heading outline in document order' })).toBeVisible();
  await expect(dialog.getByText('Only link counts are stored. Individual link URLs are not kept.')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('zero findings is represented honestly in the issues explorer', async ({ page }) => {
  const projectId = await signIn(page);
  await page.goto(`/app/p/${projectId}/audit/issues`);
  const zero = page.getByText('No issues were detected by the implemented homepage checks.');
  const table = page.getByRole('table', { name: 'Findings' }).or(page.getByRole('list', { name: 'Findings' }));
  await expect(zero.or(table)).toBeVisible();
  await expect(page.getByText(/100%|perfect seo|fully optimi[sz]ed/i)).toHaveCount(0);
});

test('a previous analysis can be selected and the latest restored', async ({ page }) => {
  const projectId = await signIn(page);
  await page.goto(`/app/p/${projectId}/audit/history`);
  await page.getByRole('link', { name: /^View results/ }).first().click();
  await expect(page).toHaveURL(/[?&]run=/);
  await expect(page.getByText(/Viewing a historical analysis #/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Viewing a historical analysis #/)).toBeVisible();
  await page.getByRole('link', { name: 'Return to latest' }).click();
  await expect(page.getByText(/Viewing a historical analysis/)).toHaveCount(0);
});

test('a run ID from another project or tenant shows nothing', async ({ page }) => {
  const projectId = await signIn(page);
  await page.goto(`/app/p/${projectId}/audit?run=00000000-0000-4000-8000-000000000000`);
  await expect(page.getByText('Analysis not available')).toBeVisible();
});

test('the audit is usable without horizontal page overflow', async ({ page }) => {
  const projectId = await signIn(page);
  await page.goto(`/app/p/${projectId}/audit`);
  await expect(page.getByRole('heading', { name: 'Website Audit', level: 1 })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
