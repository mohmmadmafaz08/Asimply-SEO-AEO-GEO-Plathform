import { clerk, setupClerkTestingToken } from '@clerk/testing/playwright';
import { expect, test } from '@playwright/test';
import { openSection, projectId, useSignedInWorkspace } from './support';

// Signed-in workspace navigation on real data. Read-only: see useSignedInWorkspace().
useSignedInWorkspace();

const SECTIONS = [
  'Overview', 'Website Audit', 'SEO Intelligence', 'AEO Intelligence', 'GEO Intelligence',
  'AI Visibility', 'Competitors', 'Content Intelligence', 'Action Plan', 'Reports', 'Settings',
];

test('lands in the workspace with all sections and the active one marked', async ({ page }) => {
  await page.goto(`/app/p/${projectId()}/overview`);
  if (!(await page.getByRole('navigation', { name: 'Primary navigation' }).isVisible())) {
    await page.getByRole('button', { name: 'Open navigation menu' }).click();
  }
  const nav = page.getByRole('navigation', { name: 'Primary navigation' });
  await expect(nav.getByRole('link')).toHaveText(SECTIONS);
  await expect(nav.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
});

test('sections, breadcrumbs, back and forward stay in sync', async ({ page }) => {
  const id = projectId();
  await page.goto(`/app/p/${id}/overview`);
  await openSection(page, 'Website Audit');
  await expect(page).toHaveURL(`/app/p/${id}/audit`);
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Website Audit');
  await openSection(page, 'Competitors');
  await expect(page).toHaveURL(`/app/p/${id}/competitors`);
  await page.goBack();
  await expect(page).toHaveURL(`/app/p/${id}/audit`);
  await page.goBack();
  await expect(page).toHaveURL(`/app/p/${id}/overview`);
  await page.goForward();
  await expect(page).toHaveURL(`/app/p/${id}/audit`);
});

test('deep links and refresh restore the settings tab', async ({ page }) => {
  const id = projectId();
  await page.goto(`/app/p/${id}/settings/business-context`);
  await expect(page.getByLabel('Industry')).not.toHaveValue('', { timeout: 15_000 });
  await page.reload();
  await expect(page).toHaveURL(`/app/p/${id}/settings/business-context`);
  await expect(page.getByLabel('Industry')).not.toHaveValue('', { timeout: 15_000 });
});

test('legacy URLs redirect into the current project', async ({ page }) => {
  await page.goto(`/app/p/${projectId()}/overview`);
  await page.goto('/app/team');
  await expect(page).toHaveURL(/\/app\/p\/[^/]+\/settings\/team$/);
});

test('the project switcher keeps the current section when switching projects', async ({ page }) => {
  const id = projectId();
  await page.goto(`/app/p/${id}/audit`);
  await page.getByRole('combobox', { name: /Website project:/ }).click();
  const options = page.getByRole('listbox').getByRole('option');
  await expect(options.first()).toBeVisible();
  await expect(page.getByRole('option', { selected: true })).toHaveCount(1);
  if ((await options.count()) < 2) {
    test.info().annotations.push({ type: 'note', description: 'Only one project in this organization; switching not exercised' });
    await page.keyboard.press('Escape');
    return;
  }
  await page.getByRole('option', { selected: false }).first().click();
  await expect(page).not.toHaveURL(new RegExp(`/app/p/${id}/`));
  // A configured project keeps the section; an unfinished one resumes onboarding.
  await expect(page).toHaveURL(/\/app\/p\/[^/]+\/audit$|\/onboarding\?project=/);
});
test('a project outside the user organizations is not shown', async ({ page }) => {
  for (const foreign of ['00000000-0000-4000-8000-000000000000', process.env.E2E_FOREIGN_PROJECT_ID].filter(Boolean)) {
    await page.goto(`/app/p/${foreign}/audit`);
    await expect(page.getByText('Website project not available')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toHaveCount(0);
  }
});

test('completed onboarding is not shown again', async ({ page }) => {
  await page.goto(`/onboarding?project=${projectId()}`);
  await expect(page).toHaveURL(`/app/p/${projectId()}/overview`);
});

test.describe('signing out and back in', () => {
  // A fresh context and session, so signing out does not revoke the shared saved session.
  test.use({ storageState: { cookies: [], origins: [] } });

  test('analysis state survives signing out and back in', async ({ page }) => {
    const id = projectId();
    await page.goto('/');
    await clerk.signIn({ page, emailAddress: process.env.E2E_CLERK_USER_EMAIL ?? '' });
    await page.goto(`/app/p/${id}/overview`);
    await expect(page.getByText('Analysis completed successfully')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login/);
    await setupClerkTestingToken({ page });
    await page.goto('/');
    await clerk.signIn({ page, emailAddress: process.env.E2E_CLERK_USER_EMAIL ?? '' });
    await page.goto(`/app/p/${id}/overview`);
    await expect(page.getByText('Analysis completed successfully')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('list', { name: 'Analysis progress' }).locator('li[data-state="done"]')).toHaveCount(5);
  });
});