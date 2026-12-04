import { expect, type Page, test } from '@playwright/test';
import { runs, serveAuditFixtures } from './fixture-routes';
import { projectId, useSignedInWorkspace } from './support';

// Browser interaction tests in the real signed-in app, with this project's analysis reads
// answered by synthetic fixtures (positive findings in all four severities). Nothing is
// written to the database; see fixture-routes.ts.
useSignedInWorkspace();

const counter = (page: Page) => page.getByText(/^(Showing \S+ of \d+ matching findings?|No matching findings)$/);

/** The filter rail on wide screens; below 1280 px the same filters in the sheet opened by "Filters". */
async function openFilters(page: Page) {
  if ((page.viewportSize()?.width ?? 1280) >= 1280) return page.getByRole('complementary', { name: 'Filters' });
  await page.getByRole('button', { name: /^Filters/ }).click();
  return page.getByRole('dialog', { name: 'Filter findings' });
}

async function closeFilters(page: Page) {
  if ((page.viewportSize()?.width ?? 1280) < 1280) await page.getByRole('dialog', { name: 'Filter findings' }).getByRole('button', { name: /^Show / }).click();
}

test('search, facet filters, sorting and clearing work together and update the URL', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'settled');
  await page.goto(`/app/p/${projectId()}/audit/issues`);
  await expect(counter(page)).toHaveText('Showing 1–6 of 6 matching findings');

  await page.getByRole('searchbox', { name: 'Search findings' }).fill('missing');
  await expect(counter(page)).toHaveText('Showing 1–2 of 2 matching findings');
  await expect(page).toHaveURL(/[?&]q=missing/);

  // Typed key by key, like a person: the space must survive, so multi-word searches work.
  const searchBox = page.getByRole('searchbox', { name: 'Search findings' });
  await searchBox.fill('');
  await searchBox.pressSequentially('is missing');
  await expect(searchBox).toHaveValue('is missing');
  await expect(counter(page)).toHaveText('Showing 1–2 of 2 matching findings');
  await searchBox.fill('');

  let filters = await openFilters(page);
  await filters.getByRole('group', { name: 'Severity' }).getByRole('checkbox', { name: /^Medium/ }).click();
  await expect(counter(page)).toHaveText('Showing 1–2 of 2 matching findings');
  await filters.getByRole('group', { name: 'Category' }).getByRole('checkbox', { name: /^Internal linking/ }).click();
  await expect(counter(page)).toHaveText('Showing 1–1 of 1 matching finding');
  await expect(page).toHaveURL(/severity=medium/);
  await expect(page).toHaveURL(/category=links/);
  // Exact counts per option, each dimension under the other filters.
  await expect(filters.getByRole('group', { name: 'Severity' }).getByRole('checkbox', { name: 'Critical 0' })).toBeVisible();
  await expect(filters.getByRole('group', { name: 'Evidence level' }).getByRole('checkbox', { name: 'Observed 1' })).toBeVisible();

  await filters.getByRole('group', { name: 'Severity' }).getByRole('checkbox', { name: /^Critical/ }).click();
  await filters.getByRole('group', { name: 'Category' }).getByRole('checkbox', { name: /^Internal linking/ }).click();
  await expect(counter(page)).toHaveText('Showing 1–3 of 3 matching findings');
  await filters.getByRole('group', { name: 'Evidence level' }).getByRole('checkbox', { name: /^Advisory/ }).click();
  await expect(counter(page)).toHaveText('No matching findings');
  await expect(page).toHaveURL(/evidence=advisory/);
  await filters.getByRole('group', { name: 'Evidence level' }).getByRole('checkbox', { name: /^Advisory/ }).click();
  await closeFilters(page);

  await page.getByLabel('Sort by').selectOption('title');
  await expect(page).toHaveURL(/sort=title/);
  const titles = page.getByRole('table', { name: 'Findings' }).locator('tbody tr td:first-child').or(
    page.getByRole('list', { name: 'Findings' }).getByRole('link'),
  );
  await expect(titles.first()).toContainText(/Meta description is missing|No internal links found/);

  const active = page.getByRole('list', { name: 'Active filters' });
  await expect(active.getByRole('button')).toHaveCount(2);
  await active.getByRole('button', { name: /Critical/ }).click();
  await expect(counter(page)).toHaveText('Showing 1–2 of 2 matching findings');
  await active.getByRole('button', { name: /Medium/ }).click();
  await expect(counter(page)).toHaveText('Showing 1–6 of 6 matching findings');
  await expect(page).toHaveURL(new RegExp(`/audit/issues\\?sort=title$`));

  filters = await openFilters(page);
  await filters.getByRole('group', { name: 'Rule' }).getByRole('checkbox', { name: /^Missing page title/ }).click();
  await expect(counter(page)).toHaveText('Showing 1–1 of 1 matching finding');
  await expect(page).toHaveURL(/rule=metadata\.title\.missing/);
});

test('the source switch is keyboard operable and every filter change costs at most two audit reads', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'settled');
  await page.goto(`/app/p/${projectId()}/audit/issues`);
  await expect(counter(page)).toHaveText('Showing 1–6 of 6 matching findings');
  await page.waitForLoadState('networkidle');
  const reads: string[] = [];
  page.on('request', (request) => { if (/\/rpc\/audit_/.test(request.url())) reads.push(new URL(request.url()).pathname.split('/').pop() ?? ''); });

  const source = page.getByRole('radiogroup', { name: 'Show findings from' });
  await expect(source).toContainText(/Website issues\s*6/);
  await source.getByRole('radio', { name: /^All/ }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(source.getByRole('radio', { name: /^Analysis limitations/ })).toBeChecked();
  await expect(page).toHaveURL(/source=limitations/);
  await expect(page.getByText('No findings match the selected filters.')).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(reads.sort(), `reads: ${reads.join(', ')}`).toEqual(['audit_finding_facets', 'audit_findings']);
});

test('no matches shows a reset action that keeps the source', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'settled');
  await page.goto(`/app/p/${projectId()}/audit/issues?source=website&severity=critical&category=headings`);
  await expect(page.getByText('No findings match the selected filters.')).toBeVisible();
  await page.getByRole('button', { name: 'Reset filters' }).click();
  await expect(counter(page)).toHaveText('Showing 1–6 of 6 matching findings');
  await expect(page).toHaveURL(/\/audit\/issues\?source=website$/);
});
test('finding details show evidence and recommendation, and close with Escape and back', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'settled');
  await page.goto(`/app/p/${projectId()}/audit/issues`);
  await page.getByRole('link', { name: /Page returned HTTP 503/ }).filter({ visible: true }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Page returned HTTP 503' })).toBeVisible();
  await expect(dialog.getByRole('region', { name: 'Observed' })).toContainText('503');
  await expect(dialog.getByRole('region', { name: 'Recommended action' })).toContainText('Make the page return HTTP 200');
  await expect(dialog.getByText('availability.http_error')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).not.toHaveURL(/finding=/);

  await page.getByRole('link', { name: /Page title is missing/ }).filter({ visible: true }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('page details link to the findings on that page', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'settled');
  await page.goto(`/app/p/${projectId()}/audit/pages`);
  await page.getByRole('link', { name: /fixture\.example/ }).filter({ visible: true }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Skipped level')).toBeVisible();
  await expect(dialog.getByText('Findings on this page (6)')).toBeVisible();
  await dialog.getByRole('link', { name: /Heading levels are skipped/ }).click();
  await expect(page).toHaveURL(/[?&]finding=/);
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Heading levels are skipped' })).toBeVisible();
});

test('pages filters live in the URL, survive refresh and the page panel, and reset', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'settled');
  await page.goto(`/app/p/${projectId()}/audit/pages`);
  const shown = page.getByText(/^Showing \S+ of \d+ matching pages?$/);
  await expect(shown).toHaveText('Showing 1–1 of 1 matching page');
  const status = page.getByRole('group', { name: 'HTTP status' });
  await expect(status.getByRole('button')).toHaveText([/5xx server error\s*1/]);
  await status.getByRole('button', { name: /5xx server error/ }).click();
  await expect(status.getByRole('button', { name: /5xx server error/ })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('group', { name: 'More' }).getByRole('button', { name: 'With findings' }).click();
  await expect(page).toHaveURL(/pstatus=5xx/);
  await expect(page).toHaveURL(/pfindings=1/);
  await page.getByLabel('Sort by').selectOption('words');
  await expect(page).toHaveURL(/psort=words/);
  await page.reload();
  await expect(shown).toHaveText('Showing 1–1 of 1 matching page');

  await page.getByRole('link', { name: /fixture\.example/ }).filter({ visible: true }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('region', { name: 'Fetch' })).toContainText('503');
  await expect(dialog.getByRole('region', { name: 'Signal collection' })).toBeVisible();
  await expect(page).toHaveURL(/pstatus=5xx.*page=|page=.*pstatus=5xx/);
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/pstatus=5xx/);
  await expect(page).not.toHaveURL(/[?&]page=/);

  await page.getByRole('searchbox', { name: 'Search pages' }).fill('nothing-matches');
  await expect(page.getByText('No pages match the selected filters.')).toBeVisible();
  await page.getByRole('button', { name: 'Reset filters' }).last().click();
  await expect(shown).toHaveText('Showing 1–1 of 1 matching page');
  await expect(page).toHaveURL(new RegExp(`/audit/pages\\?psort=words$`));
});
test('Links: the broken-links tile opens confirmed broken targets; the target panel lists referring pages', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'site');
  await page.goto(`/app/p/${projectId()}/audit`);
  await page.getByRole('link', { name: 'View broken links' }).click();
  await expect(page).toHaveURL(new RegExp(`/audit/links\\?outcome=confirmed_broken$`));
  const shown = page.getByText(/^Showing \S+ of \d+ matching targets?$/);
  await expect(shown).toHaveText(/^Showing 1.2 of 2 matching targets$/);
  const outcome = page.getByRole('group', { name: 'Outcome' });
  await expect(outcome.getByRole('button', { name: /^Confirmed broken/ })).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('link', { name: /old-offer/ }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/[?&]target=102/);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('region', { name: 'Outcome' })).toContainText('two checks at least 30 seconds apart');
  const referrers = dialog.getByRole('list', { name: 'Pages linking to this target' });
  await expect(referrers.getByRole('listitem')).toHaveCount(2);
  await referrers.getByRole('link', { name: /services/ }).click();
  await expect(page).toHaveURL(/[?&]page=/);
  await expect(page.getByRole('dialog').getByRole('region', { name: 'Fetch' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog').getByRole('region', { name: 'Outcome' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page).not.toHaveURL(/[?&]target=/);

  // Restricted and unreachable targets are listed apart and never called broken.
  await outcome.getByRole('button', { name: /^Confirmed broken/ }).click();
  await outcome.getByRole('button', { name: /^Access restricted 2/ }).click();
  await outcome.getByRole('button', { name: /^Temporarily unreachable 2/ }).click();
  await expect(shown).toHaveText(/^Showing 1.4 of 4 matching targets$/);
  await expect(page).toHaveURL(/outcome=access_restricted(,|%2C)temporarily_unreachable/);
  await page.getByRole('link', { name: /\/members/ }).filter({ visible: true }).first().click();
  const restricted = page.getByRole('dialog').getByRole('region', { name: 'Outcome' });
  await expect(restricted).toContainText('Access restricted');
  await expect(restricted).toContainText('this is not a broken link');
  await expect(restricted).not.toContainText('Confirmed broken');
});

test('Links: a homepage analysis says links were not checked', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'settled');
  await page.goto(`/app/p/${projectId()}/audit/links`);
  await expect(page.getByText(/Internal links are checked only in a full-site analysis/)).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Website Audit sections' }).getByRole('link', { name: 'Links', exact: true }))
    .toHaveAttribute('aria-current', 'page');
});

test('Indexability: technical signals of a site run open the filtered Pages and Links lists and the page panel', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'site');
  await page.goto(`/app/p/${projectId()}/audit/indexability`);
  await expect(page.getByRole('note').filter({ hasText: 'Technical indexability is not proof of Google indexing' })).toBeVisible();
  const nonIndexable = page.getByRole('list', { name: 'Non-indexable pages' });
  await nonIndexable.getByRole('link', { name: /services/ }).click();
  await expect(page).toHaveURL(/\/audit\/indexability\?page=/);
  await expect(page.getByRole('dialog').getByRole('region', { name: 'Fetch' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('link', { name: /^1 \(view in Links\)$/ }).click();
  await expect(page).toHaveURL(/\/audit\/links\?outcome=robots_blocked$/);
  await expect(page.getByText(/^Showing \S+ of \d+ matching targets?$/)).toHaveText(/^Showing 1.1 of 1 matching target$/);
  await page.goBack();
  await page.getByRole('link', { name: 'Open in Pages' }).click();
  await expect(page).toHaveURL(/\/audit\/pages\?pindex=non_indexable$/);
  await expect(page.getByText(/^Showing \S+ of \d+ matching pages?$/)).toHaveText(/^Showing 1.1 of 1 matching page$/);
});

test('Indexability: a homepage analysis says the signals were not collected; the current tab stays in view', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'settled');
  await page.goto(`/app/p/${projectId()}/audit/indexability`);
  await expect(page.getByText(/collected only in a full-site analysis/)).toBeVisible();
  const current = page.getByRole('navigation', { name: 'Website Audit sections' }).getByRole('link', { name: 'Indexability', exact: true });
  // 0.9: the tab's 1px bottom border overlaps the strip's edge and is clipped; before the fix about half the tab was cut off.
  await expect(current).toBeInViewport({ ratio: 0.9 });
});

test('all six tabs are reachable by keyboard and keep the viewed run; the header Change link opens History', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'site');
  await page.goto(`/app/p/${projectId()}/audit?run=${runs.latest.id}`);
  const tabs = page.getByRole('navigation', { name: 'Website Audit sections' });
  await expect(tabs.getByRole('link')).toHaveText(['Audit Overview', 'Issues', 'Pages', 'Links', 'Indexability', 'Analysis History']);
  for (const [label, path] of [['Links', 'links'], ['Indexability', 'indexability'], ['Pages', 'pages']]) {
    await tabs.getByRole('link', { name: label, exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`/audit/${path}\\?run=${runs.latest.id}$`));
  }
  await page.getByRole('link', { name: 'Change the analysis being viewed' }).click();
  await expect(page).toHaveURL(new RegExp(`/audit/history\\?run=${runs.latest.id}$`));
});

test('each tab of a site run costs at most four audit reads after the runs summary', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'site');
  const counts: Record<string, string[]> = {};
  let current = '';
  page.on('request', (request) => {
    if (/\/rest\/v1\/rpc\/audit_/.test(request.url())) (counts[current] ??= []).push(new URL(request.url()).pathname.split('/').pop() ?? '');
  });
  for (const path of ['', '/issues', '/pages', '/links', '/indexability', '/history']) {
    current = path || '/overview';
    await page.goto(`/app/p/${projectId()}/audit${path}`);
    await expect(page.getByRole('heading', { name: 'Website Audit', level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle');
  }
  test.info().annotations.push({ type: 'audit reads per tab', description: JSON.stringify(counts) });
  for (const [tab, reads] of Object.entries(counts)) expect(reads.length, `${tab}: ${reads.join(', ')}`).toBeLessThanOrEqual(4);
});

test('while a new analysis runs, the previous results stay and starting again is disabled', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'active');
  await page.goto(`/app/p/${projectId()}/audit`);
  await expect(page.getByText(/A new analysis is running\. The results below are from the previous successful analysis/)).toBeVisible();
  await expect(page.locator('li[data-state="current"]')).toHaveCount(1);
  const runAgain = page.getByRole('button', { name: 'Run again' });
  if (await runAgain.count()) await expect(runAgain).toBeDisabled();
  await expect(page.getByText('Website issues', { exact: true })).toBeVisible();
});

test('after a failed analysis, the error and retry show and previous results stay', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'failed');
  await page.goto(`/app/p/${projectId()}/audit`);
  await expect(page.getByText('The latest analysis failed')).toBeVisible();
  await expect(page.getByText(runs.failed.errorCode ?? '')).toBeVisible();
  await expect(page.getByText('Previous successful results are still shown below.')).toBeVisible();
  await expect(page.getByText('Website issues', { exact: true })).toBeVisible();
});

test('Audit Overview: at most four audit reads after the runs summary; tiles open their filtered lists by keyboard', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'settled');
  const reads: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (/\/rest\/v1\/(rpc\/audit_|analysis_runs)/.test(url.pathname)) reads.push(`${url.pathname.split('/').pop()}${url.search.includes('id=eq.') ? ' (run)' : ''}`);
  });
  await page.goto(`/app/p/${projectId()}/audit`);
  const fixFirst = page.getByRole('list', { name: 'Most severe website findings' });
  await expect(fixFirst.locator('li')).toHaveCount(6);
  const narrow = (page.viewportSize()?.width ?? 1280) < 640;
  await expect(fixFirst.getByRole('listitem')).toHaveCount(narrow ? 3 : 6);
  await expect(page.getByRole('link', { name: 'View all 6 website issues' })).toBeVisible({ visible: narrow });
  await expect(page.getByText('Confirmed broken links')).toBeVisible();
  await expect(page.getByText('Not available').first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  const audit = reads.filter((read) => read !== 'analysis_runs');
  expect(audit.length, `audit reads: ${audit.join(', ')}`).toBeLessThanOrEqual(4);

  const limitations = page.getByRole('link', { name: 'View limitations' });
  await limitations.focus();
  await expect(limitations).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/audit/issues\\?source=limitations$`));
});

test('Audit Overview: a Fix first row opens its finding with the keyboard; category counts open filtered issues', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'settled');
  await page.goto(`/app/p/${projectId()}/audit`);
  const first = page.getByRole('list', { name: 'Most severe website findings' }).getByRole('link').first();
  await first.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Page returned HTTP 503' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const categories = page.locator('details', { has: page.getByRole('heading', { name: 'Website issues by category' }) });
  if ((page.viewportSize()?.width ?? 1280) < 768) {
    await expect(categories).not.toHaveAttribute('open', '');
    await categories.locator('summary').click();
  }
  await categories.getByRole('link', { name: /Metadata 2/ }).click();
  await expect(page).toHaveURL(/source=website/);
  await expect(page).toHaveURL(/category=metadata/);
});

test('Overview summarises severities and links to the audit', async ({ page }) => {
  await serveAuditFixtures(page, projectId(), 'settled');
  await page.goto(`/app/p/${projectId()}/overview`);
  await expect(page.getByRole('list', { name: 'Issues by severity' })).toContainText('Critical 1');
  await page.getByRole('link', { name: 'View Website Audit' }).click();
  await expect(page).toHaveURL(`/app/p/${projectId()}/audit`);
});
