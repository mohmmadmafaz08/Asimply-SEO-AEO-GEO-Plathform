import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { serveAiFixtures } from './ai-routes';
import { COMPETITOR_ID, serveCompetitorFixtures } from './competitor-routes';
import { serveAuditFixtures } from './fixture-routes';
import { serveSeoFixtures } from './seo-routes';
import { UPDATE_ID } from '../../fixtures/updates-fixtures';
import { expectNoPageOverflow, projectId, useSignedInWorkspace } from './support';

// Design gate for the signed-in app (DESIGN.md): every workspace route at every supported width must fit the viewport,
// and none may log a console error or throw. Reads are answered by synthetic fixtures. The spec sets its own viewports,
// so it runs in one browser project. Set DESIGN_SHOTS=<dir> to save screenshots.
useSignedInWorkspace();
test.skip(({ isMobile }) => isMobile, 'This spec sets its own viewports');

const SHOTS = process.env.DESIGN_SHOTS;
const WIDTHS = [320, 375, 390, 768, 1024, 1280, 1440, 1920] as const;
/** Screenshots are kept for these widths only; every width is checked for overflow. */
const SHOT_WIDTHS: readonly number[] = [390, 768, 1440];
/** A short Windows laptop: 1366 x 768 minus browser and taskbar. */
const SHORT_LAPTOP = { width: 1366, height: 600 };

const SCREENS = [
  ['overview', '/overview'],
  ['audit-overview', '/audit'],
  ['audit-issues', '/audit/issues'],
  ['audit-pages', '/audit/pages'],
  ['audit-links', '/audit/links'],
  ['audit-indexability', '/audit/indexability'],
  ['audit-history', '/audit/history'],
  ['seo-overview', '/seo'],
  ['seo-performance', '/seo/performance'],
  ['seo-monitoring', '/seo/monitoring'],
  ['seo-updates', '/seo/updates'],
  ['seo-update-impact', `/seo/updates?update=${UPDATE_ID}`],
  ['seo-update-investigation', `/seo/updates?update=${UPDATE_ID}&area=investigation`],
  ['seo-update-recovery', `/seo/updates?update=${UPDATE_ID}&area=recovery`],
  ['seo-keywords', '/seo/keywords'],
  ['seo-strategy', '/seo/keywords?view=strategy'],
  ['seo-pages', '/seo/pages'],
  ['seo-opportunities', '/seo/opportunities'],
  ['action-plan', '/action-plan'],
  ['competitors', '/competitors'],
  ['competitors-list', '/competitors/list'],
  ['competitors-detail', `/competitors/list?site=${COMPETITOR_ID}`],
  ['competitors-topics', '/competitors/comparison'],
  ['competitors-positioning', '/competitors/comparison?compare=positioning'],
  ['competitors-questions', '/competitors/comparison?compare=questions'],
  ['competitors-technical', '/competitors/comparison?compare=technical'],
  ['competitors-opportunities', '/competitors/opportunities'],
  ['competitors-keywords', '/competitors/opportunities?view=keywords'],
  ['competitors-strategist', '/competitors/opportunities?view=strategist'],
  ['competitors-changes', '/competitors/changes?show=all'],
  ['module-unavailable', '/aeo'],
  ['settings-project', '/settings/project'],
  ['settings-business-context', '/settings/business-context'],
  ['settings-audit-log', '/settings/audit-log'],
  ['settings-organization', '/settings/organization'],
  ['settings-team', '/settings/team'],
  ['settings-integrations', '/settings/integrations'],
  ['settings-billing', '/settings/billing'],
] as const;

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(`uncaught: ${error.message}`));
  return errors;
}

async function settle(page: Page, path: string) {
  await page.goto(`/app/p/${projectId()}${path}`);
  // An open detail panel is modal: it hides the page behind it from assistive technology, not from view.
  await expect(page.getByRole('main', { includeHidden: true })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, includeHidden: true })).toBeVisible();
  if (path.includes('?site=')) await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.locator('[role=status][aria-label^="Loading"]')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByRole('status').filter({ hasText: /^Loading/ })).toHaveCount(0, { timeout: 15_000 });
}

async function shoot(page: Page, name: string, width: number) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  // The workspace scrolls inside its layout, so a full-page capture needs a tall viewport.
  const size = page.viewportSize() ?? { width, height: 900 };
  const height = await page.getByRole('main', { includeHidden: true }).evaluate((main) => main.scrollHeight + main.getBoundingClientRect().top);
  await page.setViewportSize({ width, height: Math.max(size.height, Math.min(Math.ceil(height), 4000)) });
  await page.screenshot({ path: join(SHOTS, `${name}-${width}.png`), animations: 'disabled' });
  await page.setViewportSize(size);
}

async function fixtures(page: Page) {
  await serveAuditFixtures(page, projectId(), 'site');
  await serveSeoFixtures(page, projectId(), 'connected');
  await serveAiFixtures(page, projectId(), 'stored');
  await serveCompetitorFixtures(page, projectId());
}

for (const [name, path] of SCREENS) {
  test(`${name}: fits every width and logs no error`, async ({ page }) => {
    test.slow();
    const errors = watchErrors(page);
    await fixtures(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await settle(page, path);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoPageOverflow(page, `${name} at ${width}px`);
      if (SHOT_WIDTHS.includes(width)) await shoot(page, name, width);
    }
    await page.setViewportSize(SHORT_LAPTOP);
    await expectNoPageOverflow(page, `${name} on a short laptop`);
    if (SHOTS) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.getByRole('button', { name: 'Switch to dark mode', includeHidden: true }).dispatchEvent('click');
      await shoot(page, `${name}-dark`, 1440);
    }
    expect(errors, `${name} logged errors`).toEqual([]);
  });
}

for (const [name, query] of [['organization', 'mode=new-organization'], ['website', 'mode=new-project']] as const) {
  test(`onboarding ${name}: fits every width and logs no error`, async ({ page }) => {
    test.slow();
    const errors = watchErrors(page);
    await page.goto(`/onboarding?${query}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15_000 });
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoPageOverflow(page, `onboarding ${name} at ${width}px`);
      if (SHOTS && SHOT_WIDTHS.includes(width)) await page.screenshot({ path: join(SHOTS, `onboarding-${name}-${width}.png`), animations: 'disabled' });
    }
    expect(errors).toEqual([]);
  });
}