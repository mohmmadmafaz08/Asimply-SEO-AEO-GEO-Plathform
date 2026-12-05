import { expect, type Page, test } from '@playwright/test';
import { runs, serveAuditFixtures } from './fixture-routes';
import { expectNoPageOverflow, projectId, useSignedInWorkspace } from './support';

// M4.8: comparing two finished analyses (baseline → current) in the signed-in app, with this project's reads answered
// by synthetic fixtures (tests/fixtures/audit-compare-fixtures.ts). Nothing is written to the database.
useSignedInWorkspace();

const BASE = runs.older.id;
const CURRENT = runs.latest.id;
const comparePath = (query = '') => `/app/p/${projectId()}/audit/compare${query}`;

/** Records the audit RPCs the page calls from now on. */
function recordReads(page: Page): string[] {
  const reads: string[] = [];
  page.on('request', (request) => { if (/\/rpc\/audit_/.test(request.url())) reads.push(new URL(request.url()).pathname.split('/').pop() ?? ''); });
  return reads;
}

test('History → Compare with previous opens the pair, baseline before current, with all seven classes', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'settled');
  await page.goto(`/app/p/${projectId()}/audit/history`);
  await page.getByRole('link', { name: new RegExp(`^Compare with previous`) }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(new RegExp(`/audit/compare\\?base=${BASE}&current=${CURRENT}`));
  await expect(page.getByRole('heading', { name: 'Compare analyses' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Analysis History', exact: true })).toHaveAttribute('aria-current', 'page');
  const baseline = page.getByRole('region', { name: 'Baseline analysis' });
  const current = page.getByRole('region', { name: 'Current analysis' });
  await expect(baseline).toContainText('Complete');
  await expect(current).toContainText('Partial crawl');
  await expect(page.getByText('The current analysis was a partial crawl: its coverage is not equivalent to a complete crawl.')).toBeVisible();
  const tiles = page.getByRole('list', { name: 'Findings by comparison class' });
  await expect(tiles.getByRole('listitem')).toHaveCount(7);
  await expect(tiles.getByRole('button', { name: /^Superseded 1/ })).toBeVisible();
  await expect(page.locator('main')).not.toContainText(/%|improve|fixed/i);
});

test('the default pair is written to the URL; the page needs one comparison and two overviews', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'settled');
  const reads = recordReads(page);
  await page.goto(comparePath());
  await expect(page).toHaveURL(new RegExp(`\\?base=${BASE}&current=${CURRENT}$`));
  await expect(page.getByRole('region', { name: 'Current analysis' })).toContainText('Pages');
  await page.waitForLoadState('networkidle');
  expect(reads.filter((name) => name !== 'audit_history').sort(), `reads: ${reads.join(', ')}`)
    .toEqual(['audit_compare', 'audit_run_overview', 'audit_run_overview']);
  await page.reload();
  await expect(page).toHaveURL(new RegExp(`\\?base=${BASE}&current=${CURRENT}$`));
});

test('an explicit invalid pair is explained and kept until the person chooses a recovery action', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'settled');
  await page.goto(comparePath(`?base=${CURRENT}&current=${BASE}`));
  const problem = page.getByRole('alert');
  await expect(problem).toContainText('These analyses cannot be compared');
  await expect(problem).toContainText('The baseline must be older than the current analysis.');
  await expect(page).toHaveURL(new RegExp(`\\?base=${CURRENT}&current=${BASE}$`));
  await problem.getByRole('link', { name: 'Swap baseline and current' }).click();
  await expect(page).toHaveURL(new RegExp(`\\?base=${BASE}&current=${CURRENT}$`));
  await expect(page.getByRole('list', { name: 'Findings by comparison class' })).toBeVisible();
});

test('another project\'s or an unknown analysis is not found, without saying which', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'settled');
  const unknown = '0f000000-0000-4000-8000-00000000000f';
  await page.goto(comparePath(`?base=${unknown}&current=${CURRENT}`));
  await expect(page.getByRole('alert')).toContainText('do not exist for this project, or you do not have access to them');
});

// M4.8c: the explorer. Filters live in the URL and are applied by the server; pages come from the server's cursor.
test('explorer: website findings by default, the limitations switch, class and severity filters in the URL', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'settled');
  await page.goto(comparePath(`?base=${BASE}&current=${CURRENT}`));
  const explorer = page.getByRole('region', { name: 'Compared findings' });
  await expect(explorer.getByText('Showing 1–25 of 26 matching changes')).toBeVisible();
  await expect(explorer.getByRole('note')).toContainText('2 analysis limitations match these filters and are not shown');
  // The source switch is a native radio group: arrow keys move between website findings and limitations.
  const source = explorer.getByRole('radiogroup', { name: 'Compare findings from' });
  await source.getByRole('radio', { name: /^Website findings/ }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(source.getByRole('radio', { name: /^Analysis limitations/ })).toBeChecked();
  await expect(page).toHaveURL(/csource=limitations/);
  await expect(explorer.getByText('Showing 1–2 of 2 matching changes')).toBeVisible();
  await expect(explorer.getByText(/describe what an analysis could not assess/)).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(page).not.toHaveURL(/csource=/);
  const classes = explorer.getByRole('group', { name: 'Class' });
  await classes.getByRole('button', { name: /^Superseded/ }).click();
  await explorer.getByRole('group', { name: 'Severity' }).getByRole('button', { name: 'High' }).click();
  await expect(page).toHaveURL(/cclass=superseded&cseverity=high/);
  await expect(explorer.getByText('Showing 1–1 of 1 matching change')).toBeVisible();
  await expect(explorer.getByText('Different failure').filter({ visible: true }).first()).toBeVisible();
  await page.reload();
  await expect(explorer.getByText('Showing 1–1 of 1 matching change')).toBeVisible();
  await expect(classes.getByRole('button', { name: /^Superseded/ })).toHaveAttribute('aria-pressed', 'true');
  await explorer.getByRole('button', { name: 'Reset filters' }).click();
  await expect(page).toHaveURL(new RegExp(`\\?base=${BASE}&current=${CURRENT}$`));
});

test('explorer: search is sent once typing pauses; pages come from the server and back restores the filters', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'settled');
  await page.goto(comparePath(`?base=${BASE}&current=${CURRENT}`));
  const explorer = page.getByRole('region', { name: 'Compared findings' });
  await expect(explorer.getByText('Showing 1–25 of 26 matching changes')).toBeVisible();
  const pager = explorer.getByRole('navigation', { name: 'Compared findings' });
  await expect(pager).toContainText('Page 1 of 2');
  await pager.getByRole('button', { name: 'Next' }).click();
  await expect(explorer.getByText('Showing 26–26 of 26 matching changes')).toBeVisible();
  await expect(pager).toContainText('Page 2 of 2');
  const reads = recordReads(page);
  await explorer.getByRole('searchbox', { name: 'Search compared findings' }).pressSequentially('page 1', { delay: 20 });
  await expect(page).toHaveURL(/cq=page\+1/);
  await expect(explorer.getByText(/^Showing 1–\d+ of \d+ matching changes?$/)).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(reads.filter((name) => name === 'audit_compare').length, `reads: ${reads.join(', ')}`).toBeLessThanOrEqual(2);
  await page.goto(comparePath(`?base=${BASE}&current=${CURRENT}&csort=title`));
  await expect(explorer.getByRole('combobox', { name: /Sort by/ })).toHaveValue('title');
  await page.goBack();
  await expect(page).toHaveURL(/cq=page\+1/);
  await expect(explorer.getByRole('searchbox', { name: 'Search compared findings' })).toHaveValue('page 1');
});

// M4.8d: the detail panel of one compared finding (?item=<fingerprint>).
test('details: superseded shows both failures with links to the original findings; Escape and back close it', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'settled');
  await page.goto(comparePath(`?base=${BASE}&current=${CURRENT}&cclass=superseded`));
  const explorer = page.getByRole('region', { name: 'Compared findings' });
  await explorer.getByRole('link', { name: 'Details of Page not found' }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(new RegExp(`cclass=superseded&item=${'6'.repeat(64)}`));
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await expect(dialog).toContainText('Why it is superseded, not resolved');
  await expect(dialog.getByRole('region', { name: 'Previous failure (baseline)' })).toContainText('404');
  await expect(dialog.getByRole('list', { name: 'Availability findings of the current analysis' })).toContainText('Page returned HTTP 503');
  await expect(dialog.getByRole('link', { name: /Open in the baseline analysis/ })).toHaveAttribute('href', new RegExp(`run=${BASE}&finding=b0000004`));
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).not.toHaveURL(/item=/);
  await expect(page).toHaveURL(/cclass=superseded/);

  await explorer.getByRole('link', { name: 'Details of Page not found' }).filter({ visible: true }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('details: a shared link opens an item that is not on the first page; an unknown item says so', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'settled');
  await page.goto(comparePath(`?base=${BASE}&current=${CURRENT}&item=${'1d'.repeat(32)}`));
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Heading missing on page 20' })).toBeVisible();
  await expect(dialog).toContainText('What is missing to reassess it');
  await expect(dialog.getByRole('region', { name: 'Baseline finding' })).toBeVisible();
  await page.goto(comparePath(`?base=${BASE}&current=${CURRENT}&item=${'e'.repeat(64)}`));
  await expect(page.getByRole('dialog')).toContainText('This finding is not part of the comparison of these two analyses.');
});

test('the comparison page fits the viewport', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'settled');
  await page.goto(comparePath(`?base=${BASE}&current=${CURRENT}`));
  await expect(page.getByRole('list', { name: 'Findings by comparison class' })).toBeVisible();
  await expectNoPageOverflow(page, 'compare');
});
