import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';

// M9 competitor workflow (opt-in, never part of the default suite): the signed-in test user, an editor of the synthetic
// "Competitor validation (synthetic)" organization, walks Add Competitor → Analyse → Compare → Opportunity → Evidence →
// Task → Monitor changes through the real app, PostgREST and the competitors and seo-ai Edge Functions, at desktop, tablet
// and 390 px. The competitor websites are synthetic (.example), so scripts/competitors-local.ts runs their analysis. With
// COMPETITORS_LIVE=1 the last test also reads real public websites from the app itself (robots.txt is followed, at most
// eleven pages each). No AI call is made. Setup: docs/testing/competitors-local.md (seed, `npm run dev:backend`).
// Re-seed before each run: the workflow adds competitors and creates tasks.
test.skip(process.env.COMPETITORS_WORKFLOW !== '1', 'Competitor workflow runs only with COMPETITORS_WORKFLOW=1 (synthetic seed).');
test.describe.configure({ mode: 'serial' });
test.setTimeout(3 * 60_000);

const project = (n: number) => `6d730000-0000-4000-8000-0000000000a${n}`;
const COMPARED = project(1);
const EMPTY = project(2);
const LIVE = project(3);
const ALERT = '6d730000-0000-4000-8000-0000000000e1';
const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'mobile', width: 390, height: 844 },
] as const;
/** Outside test-results (which every Playwright run empties); git-ignored. */
const SHOTS = 'tests/e2e/.local/competitors';
mkdirSync(SHOTS, { recursive: true });

const path = (id: string, tab = '', search = '') => `/app/p/${id}/competitors${tab ? `/${tab}` : ''}${search}`;
/** Reads the synthetic websites for the second project. Version 2 is the same websites two weeks later. */
const read = (version: 1 | 2) => execFileSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/competitors-local.ts', 'read', '2', String(version)], { encoding: 'utf8' });

async function open(page: Page, id: string, tab = '', search = '') {
  await page.goto(path(id, tab, search));
  await expect(page.getByRole('heading', { level: 1, name: 'Competitors' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('status', { name: 'Loading competitors' })).toHaveCount(0, { timeout: 20_000 });
}

/** The app scrolls inside the window, so the window is made as tall as the page for the picture. */
async function shot(page: Page, name: string) {
  const size = page.viewportSize()!;
  await expect(page.locator('.animate-pulse')).toHaveCount(0, { timeout: 15_000 });
  const height = await page.evaluate(() => Math.max(...[...document.querySelectorAll('main, body')].map((node) => node.scrollHeight)) + 80);
  await page.setViewportSize({ width: size.width, height: Math.min(Math.max(height, size.height), 6000) });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
  await page.setViewportSize(size);
}

const decision = (page: Page, name: RegExp) => page.getByRole('group', { name: 'Decision' }).getByRole('button', { name });

async function add(page: Page, url: string) {
  const dialog = page.getByRole('dialog', { name: 'Add a competitor' });
  if (!(await dialog.isVisible())) await page.getByRole('button', { name: 'Add competitor' }).first().click();
  await dialog.getByRole('textbox', { name: 'Website' }).fill(url);
  await dialog.getByRole('button', { name: 'Add competitor' }).click();
  return dialog;
}

test('add, analyse, compare, act and monitor', async ({ page }) => {
  await page.setViewportSize(VIEWPORTS[0]);
  await open(page, EMPTY);
  await expect(page.getByText('No competitors added', { exact: true })).toBeVisible();
  await shot(page, '01-empty-desktop');

  // Add: from the business context, then the addresses the server refuses.
  await page.getByRole('button', { name: 'Add lattice-forge.example' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a competitor' });
  await expect(dialog.getByRole('textbox', { name: 'Website' })).toHaveValue(/lattice-forge\.example/);
  await dialog.getByRole('combobox').selectOption({ label: 'Direct competitor' });
  await dialog.getByRole('button', { name: 'Add competitor' }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  for (const [address, name] of [['https://www.lattice-forge.example/pricing', 'duplicate'], ['harbour-pixel.example', 'own website'], ['http://127.0.0.1/', 'private address']]) {
    await add(page, address);
    await expect(dialog.getByRole('alert'), name).toBeVisible({ timeout: 15_000 });
  }
  await shot(page, '02-refused-address-desktop');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await open(page, EMPTY, 'list');
  await expect(page.getByText('Not analysed yet')).toBeVisible();
  await expect(page.getByText('Listed in your business context')).toBeVisible();

  // Analyse (on the synthetic websites) and compare.
  read(1);
  await open(page, EMPTY, 'comparison');
  await expect(page.getByRole('heading', { name: 'Your services' })).toBeVisible({ timeout: 15_000 });
  await shot(page, '03-comparison-topics-desktop');

  // Opportunity, evidence, edit and task.
  await open(page, EMPTY, 'opportunities');
  const card = page.locator('li[id]').filter({ hasText: 'AI Solutions' }).first();
  await card.getByText('Evidence and reasoning').click();
  await expect(card.getByText('On competitor pages')).toBeVisible();
  await expect(card.getByText('How to verify')).toBeVisible();
  await card.getByRole('button', { name: 'Edit', exact: true }).click();
  await card.getByRole('textbox', { name: /^Action/ }).fill('Write an AI Solutions page with one real project and a short FAQ.');
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(card).toContainText('(edited)', { timeout: 15_000 });
  await card.getByRole('button', { name: 'Dismiss' }).click();
  await decision(page, /^Dismissed \d/).click();
  await card.getByRole('button', { name: 'Restore' }).click();
  await expect(card).toHaveCount(0, { timeout: 15_000 });
  await decision(page, /^Open \d/).click();
  await expect(card, 'dismissing and restoring keeps the edit').toContainText('one real project');
  await card.getByRole('button', { name: 'Add to Action Plan' }).click();
  await decision(page, /^In the Action Plan \d/).click();
  await expect(card).toContainText('In the Action Plan', { timeout: 15_000 });
  await shot(page, '04-task-created-desktop');
  await card.getByRole('link', { name: 'Open in the Action Plan' }).click();
  await expect(page).toHaveURL(/action-plan/);
  await expect(page.getByText(/one real project/).first()).toBeVisible({ timeout: 20_000 });
  await shot(page, '05-action-plan-desktop');

  // Keyword suggestions are saved with their origin.
  await open(page, EMPTY, 'opportunities', '?view=keywords');
  await expect(page.getByText(/does not know which keywords a competitor ranks for/)).toBeVisible();
  await page.getByRole('button', { name: /^Save/ }).first().click();
  await expect(page.getByRole('button', { name: /Saved|Remove/ }).first()).toBeVisible({ timeout: 15_000 });

  // Monitor: the second reading records changes, and the page that was not read again is not called removed.
  read(2);
  await open(page, EMPTY, 'changes');
  const changes = page.getByRole('list', { name: 'Competitor changes' });
  await expect(changes).toContainText('Lattice Forge | Mobile and AI Product Studio in Bengaluru');
  await expect(changes).not.toContainText(/removed|deleted/i);
  await shot(page, '06-changes-desktop');
  await changes.getByRole('button', { name: 'Mark reviewed' }).first().click();
  await open(page, EMPTY, 'changes', '?show=all');
  await expect(changes.getByRole('button', { name: 'Mark as new' })).toHaveCount(1);

  // Remove: the task stays, the comparison is rebuilt.
  await open(page, EMPTY, 'list');
  await page.getByRole('button', { name: 'Remove lattice-forge.example' }).click();
  await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('No competitors added', { exact: true })).toBeVisible({ timeout: 15_000 });
});

test('four competitors: every area, the detail sheet, the alert and no AI authorization', async ({ page }) => {
  await page.setViewportSize(VIEWPORTS[0]);
  await open(page, COMPARED);
  await expect(page.getByRole('heading', { name: 'What to do first' })).toBeVisible({ timeout: 15_000 });
  await shot(page, '10-overview-desktop');
  await open(page, COMPARED, 'list');
  await expect(page.getByText(/robots\.txt could not be read|disallow|homepage could not be read/i).first()).toBeVisible();
  await shot(page, '11-competitors-desktop');
  for (const compare of ['topics', 'positioning', 'questions', 'technical']) {
    await open(page, COMPARED, 'comparison', `?compare=${compare}`);
    await shot(page, `12-comparison-${compare}-desktop`);
  }
  await open(page, COMPARED, 'opportunities');
  await page.getByText('Evidence and reasoning').first().click();
  await shot(page, '13-opportunities-desktop');
  await open(page, COMPARED, 'opportunities', '?view=keywords');
  await shot(page, '14-keywords-desktop');
  await open(page, COMPARED, 'opportunities', '?view=strategist');
  await expect(page.getByRole('heading', { name: 'Competitive strategist' })).toBeVisible();
  await shot(page, '15-strategist-desktop');
  await open(page, COMPARED, 'changes');
  await shot(page, '16-changes-desktop');
  await open(page, COMPARED, 'list');
  await page.getByRole('link', { name: 'Lattice Forge' }).first().click();
  await expect(page.getByRole('heading', { name: 'Pages in the latest reading' })).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: `${SHOTS}/17-detail-desktop.png` });

  // The alert shows competitor changes as context, with the statement that they explain nothing.
  await page.goto(`/app/p/${COMPARED}/seo/monitoring?event=${ALERT}`);
  await expect(page.getByRole('heading', { name: 'Competitor changes in this period' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Worth investigating, not an explanation/)).toBeVisible({ timeout: 15_000 });
  await page.getByRole('heading', { name: 'Competitor changes in this period' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/18-alert-context-desktop.png` });
});

test('dark theme', async ({ page }) => {
  await page.setViewportSize(VIEWPORTS[0]);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.addInitScript(() => localStorage.setItem('theme', 'dark'));
  await open(page, COMPARED);
  await expect(page.getByRole('heading', { name: 'What to do first' })).toBeVisible({ timeout: 15_000 });
  await shot(page, '19-overview-dark');
  await open(page, COMPARED, 'comparison');
  await shot(page, '19-comparison-dark');
});

for (const viewport of VIEWPORTS.slice(1)) {
  test(`responsive: every area at ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const areas = [['', ''], ['list', ''], ['comparison', ''], ['comparison', '?compare=positioning'], ['comparison', '?compare=technical'], ['opportunities', ''],
      ['opportunities', '?view=keywords'], ['changes', '']] as const;
    for (const [tab, search] of areas) {
      await open(page, COMPARED, tab, search);
      const name = `${tab || 'overview'}${search.replace(/^\?\w+=/, '-')}`;
      await expect(page.locator('.animate-pulse')).toHaveCount(0, { timeout: 15_000 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${name}: no horizontal page overflow`).toBeLessThanOrEqual(1);
      await shot(page, `20-${name}-${viewport.name}`);
    }
  });
}

test('live: the app reads real public websites', async ({ page }) => {
  test.skip(process.env.COMPETITORS_LIVE !== '1', 'Reads real public websites only with COMPETITORS_LIVE=1.');
  test.setTimeout(12 * 60_000);
  await page.setViewportSize(VIEWPORTS[0]);
  await open(page, LIVE);
  for (const domain of ['appinventiv.com', 'simform.com', 'intellectsoft.net']) {
    await page.getByRole('button', { name: `Add ${domain}` }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a competitor' });
    await dialog.getByRole('button', { name: 'Add competitor' }).click();
    await expect(dialog).toBeHidden({ timeout: 15_000 });
  }
  await page.getByRole('button', { name: 'Analyse competitors' }).click();
  await expect(page.getByText(/Waiting to start|Reading public pages/).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'What was read' })).toBeVisible({ timeout: 10 * 60_000 });
  await shot(page, '30-live-overview');
  for (const [tab, search] of [['comparison', ''], ['comparison', '?compare=positioning'], ['comparison', '?compare=technical'], ['opportunities', ''], ['opportunities', '?view=keywords']] as const) {
    await open(page, LIVE, tab, search);
    await shot(page, `31-live-${tab}${search.replace(/^\?\w+=/, '-')}`);
  }
});
