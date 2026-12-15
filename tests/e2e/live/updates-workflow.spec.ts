import { mkdirSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';

// M8 algorithm-update workflow (opt-in, never part of the default suite): the signed-in test user, an editor of the
// synthetic "Algorithm validation (synthetic)" organization, walks Timeline → Impact → Investigation → Recovery plan →
// Action Plan → Progress through the real app, PostgREST, and the search-console and seo-ai Edge Functions, at desktop,
// tablet and 390 px. The update records are Google's; the traffic is synthetic. No AI call is made and nothing is
// written to a website. Setup: docs/testing/algorithm-updates-local.md (ingest, seed, `npm run dev:backend`).
// Re-seed before each run: the workflow dismisses items and creates tasks.
test.skip(process.env.UPDATES_WORKFLOW !== '1', 'Algorithm-update workflow runs only with UPDATES_WORKFLOW=1 (synthetic seed).');
test.describe.configure({ mode: 'serial' });
test.setTimeout(3 * 60_000);

const project = (n: number) => `6d720000-0000-4000-8000-0000000000a${n}`;
const DECLINE = project(1);
const ANCHOR = /May 2026 core update/;
const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'mobile', width: 390, height: 844 },
] as const;
/** Outside test-results (which every Playwright run empties); git-ignored. */
const SHOTS = 'tests/e2e/.local/updates';
mkdirSync(SHOTS, { recursive: true });

async function openTimeline(page: Page, id: string) {
  await page.goto(`/app/p/${id}/seo/updates`);
  await expect(page.getByText(ANCHOR).first()).toBeVisible({ timeout: 20_000 });
}

async function openAnchor(page: Page, id: string) {
  await openTimeline(page, id);
  await page.getByRole('link', { name: ANCHOR }).or(page.getByRole('button', { name: ANCHOR })).first().click();
  await expect(page).toHaveURL(/[?&]update=/);
  await expect(page.getByRole('heading', { name: 'Where it changed' })).toBeVisible({ timeout: 20_000 });
}

const area = (page: Page, name: RegExp) => page.getByRole('button', { name }).or(page.getByRole('tab', { name })).or(page.getByRole('link', { name })).first();
/** The app scrolls inside the window, so the window is made as tall as the page for the picture. */
async function shot(page: Page, name: string) {
  const size = page.viewportSize()!;
  await expect(page.locator('.animate-pulse')).toHaveCount(0, { timeout: 15_000 });
  const height = await page.evaluate(() => Math.max(...[...document.querySelectorAll('main, body')].map((node) => node.scrollHeight)) + 80);
  await page.setViewportSize({ width: size.width, height: Math.min(Math.max(height, size.height), 6000) });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
  await page.setViewportSize(size);
}

test('decline: from the official timeline to a tracked recovery plan', async ({ page }) => {
  await page.setViewportSize(VIEWPORTS[0]);
  await openTimeline(page, DECLINE);
  await expect(page.getByText(/stored announcements go back to/)).toBeVisible();
  await expect(page.getByText(/Rules impact-v2/)).toBeVisible();
  await shot(page, '01-timeline-desktop');

  // Impact: ranked by another metric and dimension, with the coverage statement.
  await openAnchor(page, DECLINE);
  await shot(page, '02-impact-desktop');
  const where = page.locator('section', { has: page.getByRole('heading', { name: 'Where it changed' }) }).last();
  await where.getByRole('button', { name: 'Queries', exact: true }).click();
  await expect(where).toContainText('leaves out rare queries');
  await where.getByRole('button', { name: 'Impressions', exact: true }).click();
  await expect(where.getByRole('columnheader', { name: /Impressions before/ })).toBeVisible();
  await where.getByRole('button', { name: 'Topics', exact: true }).click();
  await expect(where.getByRole('rowheader', { name: 'Pricing' })).toBeVisible();
  await shot(page, '03-topics-by-impressions-desktop');

  await area(page, /^Investigation/).click();
  await expect(page.getByText('1 new audit finding on pages that lost clicks')).toBeVisible();
  await expect(page.getByText(/Competitors, backlinks and manual actions are not measured/)).toBeVisible();
  await shot(page, '04-investigation-desktop');

  // Recovery plan: edit, dismiss and restore keep the edit; then one task per action.
  await area(page, /^Recovery/).click();
  const item = (title: RegExp) => page.getByRole('listitem').filter({ hasText: title }).first();
  const review = item(/Review https:\/\/decline\.updates\.test\/pricing/);
  await expect(review).toContainText('2 pages lost clicks materially');
  await review.getByRole('button', { name: 'Edit' }).click();
  await review.getByRole('textbox', { name: /^Action/ }).fill('Compare the pricing page with its lost queries and add the missing plan details.');
  await review.getByRole('textbox', { name: /^Note/ }).fill('Owner: content team.');
  await review.getByRole('button', { name: 'Save' }).click();
  await expect(review).toContainText('(edited)', { timeout: 15_000 });
  await review.getByRole('button', { name: 'Dismiss' }).click();
  await expect(review.getByRole('button', { name: 'Restore' })).toBeVisible({ timeout: 15_000 });
  await review.getByRole('button', { name: 'Restore' }).click();
  await expect(review.getByRole('button', { name: 'Dismiss' })).toBeVisible({ timeout: 15_000 });
  await expect(review, 'dismissing and restoring keeps the edit and the note').toContainText('add the missing plan details');
  await expect(review).toContainText('Note: Owner: content team.');
  await review.getByRole('button', { name: 'Add to Action Plan' }).click();
  await expect(review).toContainText('In the Action Plan', { timeout: 15_000 });

  const snippet = item(/Improve how https:\/\/decline\.updates\.test\/services/);
  await snippet.getByRole('button', { name: 'Add as SEO title task' }).click();
  await expect(snippet).toContainText('In the Action Plan', { timeout: 15_000 });
  await expect(snippet.getByRole('button', { name: 'Add as SEO title task' })).toBeHidden({ timeout: 15_000 });
  await snippet.getByRole('button', { name: 'Add as meta description task' }).click();
  await expect(snippet.getByRole('button', { name: 'Add as meta description task' })).toBeHidden({ timeout: 15_000 });
  await shot(page, '05-recovery-desktop');

  // Progress: plan counts, the tasks, and the recorded website change next to Google's dates.
  await expect(page.getByText(/3 tasks: 3 to do, 0 done but not verified, 0 verified on the live page/)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Rollout completed (Google)')).toBeVisible();
  await expect(page.getByText(/Website change verified on the live page: Set the SEO title of the pricing page/)).toBeVisible();
  // The only mention of recovery is the statement that the comparison does not show one.
  await expect(page.getByText(/recovered/i)).toHaveText([/does not show that the site recovered/]);
  await shot(page, '06-recovery-progress-desktop');

  await page.getByRole('link', { name: 'Open the Action Plan' }).first().click();
  await expect(page).toHaveURL(/action-plan/);
  await expect(page.getByText(/Review https:\/\/decline\.updates\.test\/pricing/).first()).toBeVisible({ timeout: 20_000 });
  await shot(page, '07-action-plan-desktop');
});

test('scenarios: improvement, no material change, mixed, missing days, short history, no traffic', async ({ page }) => {
  await page.setViewportSize(VIEWPORTS[0]);
  for (const [n, name, label] of [[2, 'improvement', /Improvement/], [3, 'stable', /No material change/], [4, 'mixed', /Mixed/], [5, 'missing-days', /Insufficient data/],
    [6, 'short-history', /Insufficient data/], [7, 'no-traffic', /Insufficient data/]] as const) {
    await openAnchor(page, project(n));
    await expect(page.locator('main').getByText(label).first(), name).toBeVisible();
    await shot(page, `10-${name}`);
  }
});

for (const viewport of VIEWPORTS.slice(1)) {
  test(`responsive: every area at ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const fits = async (name: string) => {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${name}: no horizontal page overflow`).toBeLessThanOrEqual(1);
      await shot(page, `20-${name}-${viewport.name}`);
    };
    await openTimeline(page, DECLINE);
    await fits('timeline');
    await openAnchor(page, DECLINE);
    await fits('impact');
    for (const [label, ready] of [['Investigation', /not measured/], ['Recovery plan', /Rollout completed/]] as const) {
      await area(page, new RegExp(`^${label}`)).click();
      await expect(page.getByText(ready).first()).toBeVisible({ timeout: 15_000 });
      await fits(label.toLowerCase().replace(' ', '-'));
    }
  });
}