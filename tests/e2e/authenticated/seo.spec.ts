import { mkdirSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import type { SeoScenario } from '../../fixtures/seo-fixtures';
import { serveSeoFixtures } from './seo-routes';
import { expectNoPageOverflow, projectId, useSignedInWorkspace } from './support';

// SEO Intelligence in the real signed-in app (the E2E user is a viewer), with this project's SEO reads answered by
// synthetic fixtures (seo-routes.ts). Nothing reaches Google or changes the database. Screenshots of every tab in
// each state are written to SEO_SCREENSHOT_DIR (default test-results/m5-seo, git-ignored).
useSignedInWorkspace();

const TABS = [['overview', ''], ['performance', '/performance'], ['keywords', '/keywords'], ['pages', '/pages'], ['opportunities', '/opportunities']] as const;
const seo = (path = '') => `/app/p/${projectId()}/seo${path}`;
const visible = (page: Page, name: string | RegExp, role: 'button' | 'link' = 'button') =>
  page.getByRole(role, { name, exact: typeof name === 'string' }).filter({ visible: true }).first();
const dialog = (page: Page) => page.getByRole('dialog');

async function open(page: Page, scenario: SeoScenario, path = '') {
  const fixtures = await serveSeoFixtures(page, projectId(), scenario);
  await page.goto(seo(path));
  await expect(page.getByRole('heading', { name: 'SEO Intelligence' })).toBeVisible();
  return fixtures;
}

test('connected overview: measured totals, trend with a table view, top opportunities and top rows', async ({ page }) => {
  const fixtures = await open(page, 'connected');
  await expect(page.getByText('sc-domain:shop.example').first()).toBeVisible();
  const totals = page.getByRole('region', { name: 'Search performance' });
  await expect(totals.getByText('Clicks', { exact: true }).first()).toBeVisible();
  await expect(totals.getByText('Measured · Google Search Console')).toBeVisible();
  await expect(page.getByText(/Nov 6 – Dec 3, 2026 vs Oct 9 – Nov 5, 2026/)).toBeVisible();
  await expect(totals.getByRole('list', { name: 'Legend' })).toContainText('Previous period');
  await totals.getByRole('button', { name: 'Table view' }).click();
  await expect(totals.getByRole('table', { name: 'Clicks by day' })).toBeVisible();
  await totals.getByRole('button', { name: 'Average position' }).click();
  await expect(totals.getByText(/lower is better and the axis is reversed/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Top opportunities' })).toContainText('Low click-through rate for “running shoes”');
  await expect(page.getByRole('region', { name: 'Top queries' })).toContainText('running shoes');
  expect(fixtures.refused).toEqual([]);
});

test('monitoring: open alerts with measured figures; an alert opens its evidence and states that no cause is attributed', async ({ page }) => {
  const fixtures = await open(page, 'connected', '/monitoring');
  await expect(page.getByRole('link', { name: /^Monitoring/ }).first()).toContainText('2');
  await expect(page.getByRole('region', { name: 'Monitoring status' })).toContainText('monitor-v1');
  const alerts = page.getByRole('list', { name: 'Alerts' });
  await expect(alerts.getByRole('listitem')).toHaveCount(2);
  await expect(alerts).toContainText('Clicks declined for https://shop.example/running-shoes');
  await expect(alerts).toContainText('Average position worsened for “running shoes”');
  await alerts.getByRole('button').first().click();
  await expect(page).toHaveURL(/[?&]event=/);
  await expect(dialog(page)).toContainText('6 of 7');
  await expect(dialog(page)).toContainText('does not attribute a change');
  await expect(dialog(page)).toContainText('Set the SEO title of the running shoes page');
  // The E2E user is a viewer: no status control or task creation.
  await expect(dialog(page).getByRole('button', { name: 'Save status' })).toHaveCount(0);
  await expect(dialog(page).getByRole('button', { name: 'Create investigation task' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page).not.toHaveURL(/event=/);
  await expectNoPageOverflow(page, 'monitoring');
  expect(fixtures.refused).toEqual([]);
});

test('monitoring without a connection: an honest state, no alerts invented', async ({ page }) => {
  await open(page, 'disconnected', '/monitoring');
  await expect(page.getByRole('list', { name: 'Alerts' })).toHaveCount(0);
  await expect(page.getByText(/not connected/i).first()).toBeVisible();
});

test('keywords: search and intent filters live in the URL; a query opens its detail with landing pages and inferred intent', async ({ page }) => {
  await open(page, 'connected', '/keywords');
  await page.getByRole('searchbox', { name: 'Search queries' }).fill('running');
  await expect(page).toHaveURL(/[?&]q=running/);
  await expect(visible(page, 'shoe size guide')).toHaveCount(0);
  await page.getByRole('group', { name: 'Intent (inferred)' }).getByRole('button', { name: 'Transactional' }).click();
  await expect(page).toHaveURL(/intent=transactional/);
  await page.getByRole('group', { name: 'Intent (inferred)' }).getByRole('button', { name: 'Transactional' }).click();
  await page.getByRole('searchbox', { name: 'Search queries' }).fill('');
  await expect(page).not.toHaveURL(/[?&]q=/);
  await visible(page, /^running shoes/).click();
  await expect(page).toHaveURL(/[?&]query=[0-9a-f]{64}/);
  await expect(dialog(page)).toContainText('Landing pages (2)');
  await expect(dialog(page)).toContainText('Google does not report intent');
  await expect(dialog(page)).toContainText('More than one page appears for this query');
  await page.keyboard.press('Escape');
  await expect(page).not.toHaveURL(/query=/);
});

test('content candidates and saved keywords are separate, labelled sources', async ({ page }) => {
  await open(page, 'connected', '/keywords');
  await page.getByRole('tab', { name: 'Content candidates' }).click();
  await expect(page).toHaveURL(/view=content/);
  await expect(page.getByText(/not how often anyone searches for them/)).toBeVisible();
  await expect(page.getByRole('list', { name: 'Content candidates' })).toContainText('Also a Search Console query');
  await page.getByRole('tab', { name: 'Saved keywords' }).click();
  await expect(page).toHaveURL(/view=saved/);
  await expect(page.getByRole('list', { name: 'Saved keywords' })).toContainText('From Search Console');
  await expect(page.getByRole('group', { name: 'Filter by tag' }).getByRole('button', { name: 'core' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Edit tags/ })).toHaveCount(0); // viewers cannot edit
});

test('pages: source filter in the URL and a page detail with Search Console and audit data', async ({ page }) => {
  await open(page, 'connected', '/pages');
  await page.getByRole('combobox', { name: 'Page source' }).click();
  await page.getByRole('option', { name: /^Audit only/ }).click();
  await expect(page).toHaveURL(/source=audit/);
  await expect(page.getByRole('list', { name: 'Pages' }).getByRole('button')).toHaveCount(1);
  await page.getByRole('combobox', { name: 'Page source' }).click();
  await page.getByRole('option', { name: 'All sources' }).click();
  await page.getByRole('list', { name: 'Pages' }).getByRole('button', { name: /example\/running-shoes/ }).click();
  await expect(dialog(page)).toContainText('Website Audit (latest analysis)');
  await expect(dialog(page)).toContainText('Meta description is missing');
  await expect(dialog(page).getByRole('link', { name: 'Open in Website Audit' })).toHaveAttribute('href', /\/audit\/pages\?/);
});

test('opportunities: server counts, filters in the URL and a detail with evidence, basis and limitations', async ({ page }) => {
  await open(page, 'connected', '/opportunities');
  const priority = page.getByRole('group', { name: 'Priority' });
  await expect(priority.getByRole('button', { name: 'High 1' })).toBeVisible();
  await priority.getByRole('button', { name: 'High 1' }).click();
  await expect(page).toHaveURL(/priority=high/);
  await expect(page.getByText('1 open · highest priority first')).toBeVisible();
  await page.getByRole('button', { name: /Low click-through rate for “running shoes”/ }).click();
  await expect(page).toHaveURL(/rec=/);
  await expect(dialog(page)).toContainText('Median CTR in this position bucket');
  await expect(dialog(page)).toContainText('11%');
  await expect(dialog(page)).toContainText('Search Console (measured)');
  await expect(dialog(page)).toContainText('No change is applied automatically');
  await expect(page.getByRole('button', { name: /Refresh insights/ })).toHaveCount(0); // viewers cannot refresh
});

test('search performance: breakdowns, another search type, and an honest empty state for a type without data', async ({ page }) => {
  await open(page, 'connected', '/performance');
  await expect(page.getByRole('region', { name: 'By device' })).toContainText('Mobile');
  await expect(page.getByRole('region', { name: 'By country' })).toContainText('USA');
  await page.getByRole('combobox', { name: 'Search type' }).click();
  await page.getByRole('option', { name: 'Video search' }).click();
  await expect(page).toHaveURL(/type=video/);
  await expect(page.getByText('No video search data collected')).toBeVisible();
});

test('what changed: losses, gains and new queries between equal periods, kind and rows in the URL', async ({ page }) => {
  const fixtures = await open(page, 'connected', '/performance');
  const changes = page.getByRole('region', { name: 'What changed' });
  await expect(changes).toContainText('running shoes');
  await expect(changes).toContainText(/Rows with at least 10 impressions in either period/);
  await expect(changes).toContainText(/belong to queries Google does not list/);
  await changes.getByRole('group', { name: 'Change' }).getByRole('button', { name: /^Gains/ }).click();
  await expect(page).toHaveURL(/change=gains/);
  await expect(changes).toContainText('buy trail running shoes');
  await changes.getByRole('group', { name: 'Change' }).getByRole('button', { name: /^No longer shown/ }).click();
  await expect(changes).toContainText('Nothing that was shown in the previous period disappeared.');
  await changes.getByRole('group', { name: 'Rows' }).getByRole('button', { name: 'Pages' }).click();
  await expect(page).toHaveURL(/cdim=page/);
  await page.goto(seo('?compare=none'));
  await expect(page.getByRole('region', { name: 'What changed' })).toHaveCount(0);
  expect(fixtures.refused).toEqual([]);
});

test('keyword opportunities: measured queries only, typed filters, no volume or difficulty', async ({ page }) => {
  await open(page, 'connected', '/keywords');
  await page.getByRole('tab', { name: 'Keyword opportunities' }).click();
  await expect(page).toHaveURL(/view=opportunities/);
  await expect(page.getByText(/no search volume, keyword difficulty or traffic estimates/)).toBeVisible();
  await expect(page.getByRole('button', { name: /No page focuses on “waterproof hiking boots”/ })).toBeVisible();
  await page.getByRole('group', { name: 'Type' }).getByRole('button', { name: /^Content gap/ }).click();
  await expect(page).toHaveURL(/rtype=content_gap/);
  await expect(page.getByRole('button', { name: /No page focuses on “waterproof hiking boots”/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Low click-through rate for/ })).toHaveCount(0);
});

test('opportunities v2: categories, effort, validation and merged items; thresholds are read-only for viewers', async ({ page }) => {
  await open(page, 'connected', '/opportunities');
  await page.getByRole('group', { name: 'Category' }).getByRole('button', { name: 'Content gaps' }).click();
  await expect(page).toHaveURL(/rtype=content_gap%2Ctopic_coverage|rtype=content_gap,topic_coverage/);
  await expect(page.getByText('2 open · highest priority first')).toBeVisible();
  await page.getByRole('button', { name: /No page focuses on “waterproof hiking boots”/ }).click();
  await expect(dialog(page)).toContainText('High effort');
  await expect(dialog(page)).toContainText('How to validate');
  await expect(dialog(page)).toContainText('merged into this item');
  await expect(dialog(page)).toContainText('Search Console impressions (observed)');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Rules and evidence thresholds' }).click();
  await expect(page.getByText('An owner, admin or editor can change the thresholds.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save thresholds' })).toHaveCount(0);
});

test('page detail: Google URL Inspection is shown apart from the audit; viewers cannot request one', async ({ page }) => {
  await open(page, 'connected', '/pages');
  await page.getByRole('list', { name: 'Pages' }).getByRole('button', { name: /example\/running-shoes/ }).click();
  await expect(dialog(page)).toContainText('Google indexing (URL Inspection)');
  await expect(dialog(page)).toContainText('Indexed (Google reports the URL is on Google)');
  await expect(dialog(page)).toContainText('Submitted and indexed');
  await expect(dialog(page)).toContainText('An owner, admin or editor can request an inspection.');
  await expect(dialog(page).getByRole('button', { name: /Inspect/ })).toHaveCount(0);
  await expect(dialog(page)).toContainText('Website Audit (latest analysis)');
});

test('not connected, not configured, reconnect and no data yet each explain the state without zeros', async ({ page }) => {
  const disconnected = await open(page, 'disconnected');
  await expect(page.getByText('Search Console is not connected').first()).toBeVisible();
  await expect(page.getByText(/An owner, admin or editor can connect it/)).toBeVisible();
  await expect(page.getByText(/^0$/)).toHaveCount(0);
  await disconnected.stop();
  for (const [scenario, text] of [['not_configured', 'Google Search Console is not configured'], ['reauth', 'Search Console needs to be reconnected'],
    ['empty', 'No Search Console data collected yet']] as const) {
    const fixtures = await serveSeoFixtures(page, projectId(), scenario);
    await page.goto(seo());
    await expect(page.getByText(text).first()).toBeVisible();
    await fixtures.stop();
  }
});

test('while the status loads, the page shows a labelled loading state', async ({ page }) => {
  await serveSeoFixtures(page, projectId(), 'connected', { hold: true });
  await page.goto(seo());
  await expect(page.getByRole('status', { name: 'Loading SEO Intelligence' })).toBeVisible();
});

test('dark mode: every connected tab renders and fits (screenshots)', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const dir = `${process.env.SEO_SCREENSHOT_DIR ?? 'test-results/m5-seo'}/${testInfo.project.name}`;
  mkdirSync(dir, { recursive: true });
  await open(page, 'connected');
  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  for (const [name, path] of TABS) {
    await page.goto(seo(path));
    await expect(page.getByRole('navigation', { name: 'SEO Intelligence sections' })).toBeVisible();
    await expect(page.locator('[role=status][aria-label^="Loading"]')).toHaveCount(0, { timeout: 15_000 });
    await expect(page.locator('html')).toHaveClass(/dark/);
    await expectNoPageOverflow(page, `dark ${name}`);
    const size = page.viewportSize() ?? { width: 1280, height: 720 };
    await page.setViewportSize({ width: size.width, height: 2600 });
    await page.screenshot({ path: `${dir}/dark-connected-${name}.png` });
    await page.setViewportSize(size);
  }
});

test('every tab in each state fits the viewport (screenshots)', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const dir = `${process.env.SEO_SCREENSHOT_DIR ?? 'test-results/m5-seo'}/${testInfo.project.name}`;
  mkdirSync(dir, { recursive: true });
  for (const scenario of ['connected', 'disconnected', 'empty', 'loading'] as const) {
    const fixtures = await serveSeoFixtures(page, projectId(), scenario === 'loading' ? 'connected' : scenario, { hold: scenario === 'loading' });
    for (const [name, path] of TABS) {
      await page.goto(seo(path));
      await expect(scenario === 'loading' ? page.getByRole('status', { name: 'Loading SEO Intelligence' })
        : page.getByRole('navigation', { name: 'SEO Intelligence sections' })).toBeVisible();
      if (scenario !== 'loading') await expect(page.locator('[role=status][aria-label^="Loading"]')).toHaveCount(0, { timeout: 15_000 });
      await expectNoPageOverflow(page, `${scenario} ${name}`);
      // The workspace scrolls inside its layout, so a full-page capture needs a tall viewport.
      const size = page.viewportSize() ?? { width: 1280, height: 720 };
      await page.setViewportSize({ width: size.width, height: 2600 });
      await page.screenshot({ path: `${dir}/${scenario}-${name}.png` });
      await page.setViewportSize(size);
    }
    await fixtures.stop();
  }
});
