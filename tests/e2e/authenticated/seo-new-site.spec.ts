import { mkdirSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { serveAiFixtures } from './ai-routes';
import { serveAuditFixtures } from './fixture-routes';
import { serveSeoFixtures } from './seo-routes';
import { expectNoPageOverflow, projectId, useSignedInWorkspace } from './support';

// SEO Intelligence for a website Google has not shown to anyone: real zeros, and work that needs no search traffic.
// Synthetic fixtures; nothing reaches Google, the AI provider or the database.
useSignedInWorkspace();

const seo = (path = '') => `/app/p/${projectId()}/seo${path}`;
async function open(page: Page, path = '') {
  await serveAuditFixtures(page, projectId(), 'site');
  await serveAiFixtures(page, projectId(), 'empty');
  await serveSeoFixtures(page, projectId(), 'unseen');
  await page.goto(seo(path));
  await expect(page.getByRole('heading', { level: 1, name: 'SEO Intelligence' })).toBeVisible();
}
async function shoot(page: Page, name: string, project: string) {
  await expectNoPageOverflow(page, name);
  if (!process.env.DESIGN_SHOTS) return;
  mkdirSync(process.env.DESIGN_SHOTS, { recursive: true });
  const size = page.viewportSize() ?? { width: 1280, height: 720 };
  await page.setViewportSize({ width: size.width, height: 2400 });
  await page.screenshot({ path: `${process.env.DESIGN_SHOTS}/${name}-${project}.png`, animations: 'disabled' });
  await page.setViewportSize(size);
}

test('overview explains the zero, leads with the next step and keeps the numbers one click away', async ({ page }, testInfo) => {
  await open(page);
  const status = page.getByRole('region', { name: 'Search visibility' });
  await expect(status).toContainText('Google did not show this website in web search in this period.');
  await expect(status).toContainText('a real zero and not missing data');
  await expect(status).toContainText('the one page checked so far as not indexed');
  await expect(page.getByRole('region', { name: 'What to do next' }).getByRole('listitem').first()).toContainText('Google has not indexed the homepage');
  await expect(page.getByRole('region', { name: 'Your services as keywords' })).toContainText('If you offer it, create a page about Custom insoles.');
  await expect(page.getByRole('region', { name: 'Fix first' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'AI Business SEO Summary' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Top queries' })).toHaveCount(0);
  await shoot(page, 'new-site-overview', testInfo.project.name);
  await expect(status.getByText('Impressions', { exact: true })).toHaveCount(0);
  await status.getByText('Show the search performance numbers').click();
  await expect(status.getByText('Impressions', { exact: true }).first()).toBeVisible();
  await expect(status.getByRole('figure', { name: 'Clicks by day' })).toBeVisible();
});

test('every AI tool is reachable from the overview', async ({ page }) => {
  await open(page);
  const tools = page.getByRole('region', { name: 'AI tools that work without search traffic' });
  await expect(tools.getByRole('link', { name: 'Open plan' })).toHaveAttribute('href', /action-plan$/);
  await tools.getByRole('button', { name: 'Ask the Copilot' }).click();
  await expect(page.getByRole('dialog').getByLabel('Your question')).toHaveValue(/so that Google can find this website/);
  await page.keyboard.press('Escape');
  await tools.getByRole('link', { name: 'Open strategy' }).click();
  await expect(page.getByRole('heading', { name: 'Keyword and content strategy' })).toBeVisible();
});

test('keyword ideas are labelled as suggestions and say what to do on which page', async ({ page }, testInfo) => {
  await open(page, '/keywords');
  await page.getByRole('button', { name: 'See keyword ideas' }).click();
  await expect(page).toHaveURL(/view=ideas/);
  const panel = page.getByRole('tabpanel', { name: 'Keyword ideas' });
  await expect(panel).toContainText('not measured searches');
  await expect(panel).toContainText('no search volume, difficulty, cost or ranking data');
  const local = panel.getByRole('listitem').filter({ hasText: 'running shoes in pune' });
  await expect(local).toContainText('Transactional');
  await expect(local).toContainText('Partly named');
  await expect(local).toContainText('Name “pune” on this page, where it is true for your business.');
  await expect(panel.getByRole('button', { name: /^Save keyword/ })).toHaveCount(0);
  await shoot(page, 'new-site-ideas', testInfo.project.name);
  await local.getByRole('button', { name: 'Running shoes | Shop Example' }).click();
  await expect(page.getByRole('dialog')).toContainText('AI On-Page Optimizer');
});

test('search performance says the zeros are real and points to the next step', async ({ page }) => {
  await open(page, '/performance');
  await expect(page.getByText('Google reported no impressions in this range')).toBeVisible();
  await page.getByRole('link', { name: 'See what to do next' }).click();
  await expect(page.getByRole('region', { name: 'What to do next' })).toBeVisible();
});
