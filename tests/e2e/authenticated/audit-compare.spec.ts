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

test('the comparison page fits the viewport', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'settled');
  await page.goto(comparePath(`?base=${BASE}&current=${CURRENT}`));
  await expect(page.getByRole('list', { name: 'Findings by comparison class' })).toBeVisible();
  await expectNoPageOverflow(page, 'compare');
});
