import { expect, test } from '@playwright/test';
import { projectId, useSignedInWorkspace } from './support';

// Keyboard and theme behaviour of the redesigned shell. Read-only.
useSignedInWorkspace();
test.skip(({ isMobile }) => isMobile, 'Keyboard behaviour is checked on the desktop project');

test('the command palette works with the keyboard alone', async ({ page }) => {
  await page.goto(`/app/p/${projectId()}/competitors`);
  await expect(page.getByRole('heading', { level: 1, name: 'Competitors' })).toBeVisible();
  await page.keyboard.press('Control+k');
  const search = page.getByRole('combobox', { name: 'Search pages and websites' });
  await expect(search).toBeFocused();
  const selected = page.getByRole('option', { selected: true });
  await expect(selected).toHaveText(/^Overview/);
  await search.press('ArrowDown');
  await expect(selected).toHaveText(/^Website Audit/);
  await search.press('ArrowUp');
  await search.press('ArrowUp');
  await expect(selected).not.toHaveText(/^Overview|^Website Audit/);
  await search.fill('settings: team');
  await expect(page.getByRole('option')).toHaveCount(1);
  await search.press('Enter');
  await expect(page).toHaveURL(`/app/p/${projectId()}/settings/team`);
  await expect(search).toHaveCount(0);
});

test('settings sections are links with one current section', async ({ page }) => {
  await page.goto(`/app/p/${projectId()}/settings/project`);
  const sections = page.getByRole('navigation', { name: 'Settings sections' });
  await expect(sections.locator('[aria-current="page"]')).toHaveText('Project');
  await sections.getByRole('link', { name: 'Integrations' }).click();
  await expect(page).toHaveURL(`/app/p/${projectId()}/settings/integrations`);
  await expect(sections.locator('[aria-current="page"]')).toHaveText('Integrations');
  await expect(page.getByRole('region', { name: 'Integrations' })).toBeVisible();
});

test('the saved dark theme is applied before the app starts', async ({ page }) => {
  await page.goto(`/app/p/${projectId()}/overview`);
  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  await page.route('**/assets/*.js', (route) => route.abort());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveClass(/dark/);
});
