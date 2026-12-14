import { mkdirSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';

// M7 monitoring workflow (opt-in, never part of the default suite): the signed-in test user, an owner of the synthetic
// "Monitoring validation (synthetic)" organization, walks Monitor → Detect → Investigate → Create Task → Track on the
// seeded scenarios, through the real app, PostgREST, the search-console and seo-ai Edge Functions, at desktop, tablet and
// 390 px. Nothing reaches Google: the seed holds no token and no AI call is made (the explanation is never requested).
// Setup: docs/testing/monitoring-local.md (seed, `npm run dev:backend`).
test.skip(process.env.MONITORING_WORKFLOW !== '1', 'Monitoring workflow runs only with MONITORING_WORKFLOW=1 (synthetic seed).');
test.describe.configure({ mode: 'serial' });
test.setTimeout(3 * 60_000);

const project = (suffix: string) => `6d710000-0000-4000-8000-0000000000${suffix}`;
const DECLINE = project('a1');
const SCENARIOS = { stable: project('a2'), improvement: project('a3'), low: project('a4'), missing: project('a5'), fresh: project('a6'), revoked: project('a7') };
const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'mobile', width: 390, height: 844 },
] as const;
/** Outside test-results (which every Playwright run empties); git-ignored. */
const SHOTS = 'tests/e2e/.local/monitoring';
mkdirSync(SHOTS, { recursive: true });

const monitoringPath = (id: string) => `/app/p/${id}/seo/monitoring`;
const statusPanel = (page: Page) => page.getByRole('heading', { name: 'Monitoring status' });
const alertList = (page: Page) => page.getByRole('list', { name: 'Alerts' });

async function openMonitoring(page: Page, id: string) {
  await page.goto(monitoringPath(id));
  await expect(statusPanel(page)).toBeVisible({ timeout: 20_000 });
}

test('decline: detect, investigate, create a task and track it', async ({ page }) => {
  await page.setViewportSize(VIEWPORTS[0]);
  await openMonitoring(page, DECLINE);
  await expect(page.getByText('Evaluated', { exact: true }).first()).toBeVisible();
  await expect(alertList(page).getByRole('listitem')).toHaveCount(4);
  await page.screenshot({ path: `${SHOTS}/01-alerts-desktop.png`, fullPage: true });

  // Investigate: the first alert opens in the drawer with figures, evidence and the no-cause statement.
  await alertList(page).getByRole('button').first().click();
  const drawer = page.getByRole('dialog');
  await expect(drawer).toBeVisible();
  await expect(page).toHaveURL(/[?&]event=/);
  await expect(drawer.getByRole('heading', { name: 'Needs investigation' })).toBeVisible({ timeout: 15_000 });
  await expect(drawer).toContainText('does not attribute a change');
  await expect(drawer.getByText(/same weekday/i).first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/02-alert-detail-desktop.png`, fullPage: true });

  // Create Task: an investigation task in the Action Plan, linked from the alert (once: the button then opens it).
  const create = drawer.getByRole('button', { name: 'Create investigation task' });
  const open = drawer.getByRole('link', { name: 'Open the investigation task' });
  await expect(create.or(open)).toBeVisible();
  if (await create.isVisible()) await create.click();
  await expect(open).toBeVisible({ timeout: 20_000 });
  await expect(create).toBeHidden();
  await expect(drawer.getByText('Investigation task created')).toBeVisible();
  const eventUrl = page.url();

  // Track: creating the task moved the alert from New to Investigating on the server.
  const status = drawer.getByRole('group', { name: 'Alert status' });
  const history = drawer.getByRole('region', { name: 'History' });
  await expect(status.getByRole('button', { name: 'Investigating', pressed: true })).toBeVisible({ timeout: 15_000 });
  await expect(history).toContainText('Status New → Investigating');
  await expect(history).toContainText('A task was created.');

  // Resolve with a note, then reopen: each change is recorded with its actor and note.
  const change = async (to: string, from: string, note: string) => {
    await status.getByRole('button', { name: to }).click();
    await drawer.getByLabel('Note for the status change (optional)').fill(note);
    await drawer.getByRole('button', { name: 'Save status' }).click();
    await expect(history).toContainText(`Status ${from} → ${to}`, { timeout: 15_000 });
    await expect(history).toContainText(note);
    await expect(status.getByRole('button', { name: to, pressed: true })).toBeVisible();
  };
  await change('Resolved', 'Investigating', 'The pricing page title was restored; checking again after the next sync.');
  await page.screenshot({ path: `${SHOTS}/03-alert-resolved-desktop.png`, fullPage: true });
  await change('Investigating', 'Resolved', 'Reopened: clicks have not recovered yet.');
  await page.screenshot({ path: `${SHOTS}/03b-alert-reopened-desktop.png`, fullPage: true });

  // The task in the Action Plan carries the alert as its source and links back to it.
  await open.click();
  await expect(page).toHaveURL(/action-plan.*[?&]task=/, { timeout: 15_000 });
  await expect(page.getByText('Monitoring alert').first()).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: `${SHOTS}/04-task-in-action-plan-desktop.png`, fullPage: true });

  // Back on the alert: still open (Investigating), no second task offered.
  await page.goto(eventUrl);
  await expect(page.getByRole('dialog').getByRole('link', { name: 'Open the investigation task' })).toBeVisible({ timeout: 20_000 });
});

test('scenarios: stable, improvement, low volume, missing days, new site, revoked authorization', async ({ page }) => {
  await page.setViewportSize(VIEWPORTS[0]);
  await openMonitoring(page, SCENARIOS.stable);
  await expect(page.getByText('No open alerts')).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: `${SHOTS}/10-stable.png`, fullPage: true });

  await openMonitoring(page, SCENARIOS.improvement);
  await expect(alertList(page).getByRole('listitem')).toHaveCount(6, { timeout: 15_000 });
  await page.screenshot({ path: `${SHOTS}/11-improvement.png`, fullPage: true });

  await openMonitoring(page, SCENARIOS.low);
  await expect(page.getByText('No open alerts')).toBeVisible({ timeout: 15_000 });

  await openMonitoring(page, SCENARIOS.missing);
  await expect(page.getByText('Incomplete data').first()).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: `${SHOTS}/12-missing-days.png`, fullPage: true });

  await openMonitoring(page, SCENARIOS.fresh);
  await expect(page.getByText('Not enough history yet').first()).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: `${SHOTS}/13-new-site.png`, fullPage: true });

  await openMonitoring(page, SCENARIOS.revoked);
  await expect(page.getByRole('alert').filter({ hasText: 'Search Console needs to be reconnected' })).toHaveCount(1, { timeout: 15_000 });
  await expect(page.getByRole('region', { name: 'Monitoring status' })).toContainText('Scheduled synchronization is paused');
  await page.screenshot({ path: `${SHOTS}/14-revoked.png`, fullPage: true });
});

for (const viewport of VIEWPORTS.slice(1)) {
  test(`responsive: monitoring and alert detail at ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openMonitoring(page, DECLINE);
    await expect(alertList(page)).toBeVisible({ timeout: 15_000 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, 'no horizontal page overflow').toBeLessThanOrEqual(1);
    await page.screenshot({ path: `${SHOTS}/20-alerts-${viewport.name}.png`, fullPage: true });
    await alertList(page).getByRole('button').first().click();
    await expect(page.getByRole('dialog').getByRole('heading', { name: 'Needs investigation' })).toBeVisible({ timeout: 15_000 });
    // The drawer slides in; once settled it lies within the viewport and nothing inside it is wider.
    await page.waitForFunction(() => {
      const dialog = document.querySelector('[role="dialog"]');
      return dialog !== null && dialog.getBoundingClientRect().right <= window.innerWidth + 1 && dialog.scrollWidth <= dialog.clientWidth + 1;
    });
    await page.screenshot({ path: `${SHOTS}/21-alert-detail-${viewport.name}.png` });
  });
}
