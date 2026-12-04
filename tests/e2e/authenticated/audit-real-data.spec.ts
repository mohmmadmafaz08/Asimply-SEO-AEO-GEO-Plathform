import { expect, test } from '@playwright/test';
import { projectId, useSignedInWorkspace } from './support';

// Website Audit against the project's real, persisted analysis results. Read-only; needs at
// least two succeeded runs. Assertions avoid hardcoded production values.
useSignedInWorkspace();

test('Overview links to the Website Audit, and all six tabs open by clicking', async ({ page }) => {
  const id = projectId();
  await page.goto(`/app/p/${id}/overview`);
  await page.getByRole('link', { name: 'View Website Audit' }).click();
  await expect(page).toHaveURL(`/app/p/${id}/audit`);
  await expect(page.getByRole('heading', { name: 'Website Audit', level: 1 })).toBeVisible();
  await expect(page.getByText('Homepage only (other pages are not crawled yet)')).toBeVisible();

  const tabs = page.getByRole('navigation', { name: 'Website Audit sections' });
  for (const [label, path] of [['Issues', '/issues'], ['Pages', '/pages'], ['Links', '/links'], ['Indexability', '/indexability'], ['Analysis History', '/history'], ['Audit Overview', '']]) {
    await tabs.getByRole('link', { name: label, exact: true }).click();
    await expect(page).toHaveURL(`/app/p/${id}/audit${path}`);
    await expect(tabs.getByRole('link', { name: label, exact: true })).toHaveAttribute('aria-current', 'page');
  }
  await expect(page.getByRole('definition').filter({ hasText: /^\d+$/ }).first()).toBeVisible();
});

test('the analysed page opens with metadata, headings and link counts, and closes with back', async ({ page }) => {
  await page.goto(`/app/p/${projectId()}/audit/pages`);
  await page.getByRole('table', { name: 'Analysed pages' }).getByRole('link').or(page.getByRole('list', { name: 'Analysed pages' }).getByRole('link'))
    .filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/[?&]page=/);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Page details' }).or(dialog.getByText('Page details'))).toBeVisible();
  await expect(dialog.getByText(/\d+ characters/).first()).toBeVisible();
  await expect(dialog.getByRole('list', { name: 'Heading outline in document order' }).getByRole('listitem').first()).toBeVisible();
  await expect(dialog.getByText(/Link targets are stored for link checks; their addresses are not shown here/)).toBeVisible();
  await expect(dialog.getByRole('region', { name: 'Signal collection' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goForward();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('the issues explorer reflects the stored findings honestly', async ({ page }) => {
  await page.goto(`/app/p/${projectId()}/audit/issues`);
  const zero = page.getByText('No issues were detected by the implemented homepage checks.');
  const results = page.getByText(/of \d+ matching findings?$/);
  await expect(zero.or(results)).toBeVisible();
  await expect(page.getByText(/100%|perfect seo|fully optimi[sz]ed/i)).toHaveCount(0);
});

test('a previous run can be selected, survives refresh and back, and Return to latest restores', async ({ page }) => {
  const id = projectId();
  await page.goto(`/app/p/${id}/audit/history`);
  const viewResults = page.getByRole('link', { name: /^View results/ }).filter({ visible: true });
  await viewResults.first().click();
  await expect(page).toHaveURL(new RegExp(`/app/p/${id}/audit\\?run=`));
  const banner = page.getByText(/Viewing a historical analysis #[0-9a-f]{8}/);
  await expect(banner).toBeVisible();
  await page.reload();
  await expect(banner).toBeVisible();
  await page.getByRole('navigation', { name: 'Website Audit sections' }).getByRole('link', { name: 'Pages', exact: true }).click();
  await expect(page).toHaveURL(/\/audit\/pages\?run=/);
  await expect(banner).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/app/p/${id}/audit\\?run=`));
  await page.getByRole('link', { name: 'Return to latest' }).click();
  await expect(page).toHaveURL(`/app/p/${id}/audit`);
  await expect(page.getByText(/Viewing a historical analysis/)).toHaveCount(0);
});

test('the browser reads audit results only through bounded server queries (M4.6)', async ({ page }) => {
  const tableReads: string[] = [];
  const pageSizes: Promise<number | null>[] = [];
  page.on('request', (request) => {
    if (/\/rest\/v1\/analysis_(findings|pages|finding_pages|page_links|url_checks)\?/.test(request.url())) tableReads.push(request.url());
  });
  page.on('response', (response) => {
    if (!/\/rest\/v1\/rpc\/audit_/.test(response.url())) return;
    pageSizes.push(response.json().then((body: { items?: unknown[] }) => (Array.isArray(body.items) ? body.items.length : null), () => null));
  });
  const id = projectId();
  for (const path of ['', '/issues', '/pages', '/links', '/indexability', '/history']) {
    await page.goto(`/app/p/${id}/audit${path}`);
    await expect(page.getByRole('heading', { name: 'Website Audit', level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle');
  }
  const sizes = (await Promise.all(pageSizes)).filter((size): size is number => size !== null);
  expect(tableReads, 'no whole-table reads of findings or pages').toEqual([]);
  expect(sizes.length).toBeGreaterThan(0);
  expect(Math.max(...sizes), 'every list response is at most one page').toBeLessThanOrEqual(25);
});

test('a run ID from another project or tenant shows nothing', async ({ page }) => {
  await page.goto(`/app/p/${projectId()}/audit?run=00000000-0000-4000-8000-000000000000`);
  await expect(page.getByText('Analysis not available')).toBeVisible();
});
