import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { serveAuditFixtures } from './fixture-routes';
import { expectNoPageOverflow, projectId, useSignedInWorkspace } from './support';

// Layout of the complete signed-in workspace (sidebar, top bar, drawers) in the desktop,
// tablet and mobile projects, light and dark. Uses the positive-findings fixtures so tables
// and cards have content. Set E2E_SCREENSHOTS=<dir> to save screenshots.
useSignedInWorkspace();

const SHOTS = process.env.E2E_SCREENSHOTS;
const SCREENS = [
  ['overview', '/overview'],
  ['audit-overview', '/audit'],
  ['audit-issues', '/audit/issues'],
  ['audit-pages', '/audit/pages'],
  ['audit-history', '/audit/history'],
] as const;

for (const theme of ['light', 'dark'] as const) {
  test(`${theme}: workspace and audit screens fit the viewport`, async ({ page }) => {
    // Seven full page loads in one test; the default budget is for a single screen.
    test.slow();
    await serveAuditFixtures(page, projectId(), 'failed');
    await page.goto(`/app/p/${projectId()}/overview`);
    if (theme === 'dark') {
      await page.getByRole('button', { name: 'Switch to dark mode' }).click();
      await expect(page.locator('html')).toHaveClass(/dark/);
    }
    const project = test.info().project.name;
    for (const [name, path] of SCREENS) {
      await page.goto(`/app/p/${projectId()}${path}`);
      await expect(page.getByRole('main')).toBeVisible();
      await expect(page.getByRole('status', { name: /Loading/ })).toHaveCount(0, { timeout: 15_000 });
      await expectNoPageOverflow(page, `${project} ${theme} ${name}`);
      if (SHOTS) await page.screenshot({ path: join(SHOTS, `${project}-${theme}-${name}.png`), fullPage: true });
    }
    await page.goto(`/app/p/${projectId()}/audit/pages`);
    await page.getByRole('link', { name: /Inspect|fixture\.example/ }).filter({ visible: true }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expectNoPageOverflow(page, `${project} ${theme} page drawer`);
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `${project}-${theme}-page-drawer.png`) });
  });
}
