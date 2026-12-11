import { mkdirSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { type AiScenario, serveAiFixtures } from './ai-routes';
import { serveSeoFixtures } from './seo-routes';
import { expectNoPageOverflow, projectId, useSignedInWorkspace } from './support';

// AI SEO Intelligence in the real signed-in app. The E2E user is a viewer: stored AI results are readable, nothing can be
// generated. AI and SEO reads are answered by synthetic fixtures (ai-routes.ts, seo-routes.ts); nothing reaches the AI
// provider or Google, and any generate, ask or write request fails the test. Screenshots go to AI_SCREENSHOT_DIR
// (default test-results/m5-ai, git-ignored).
useSignedInWorkspace();

const base = () => `/app/p/${projectId()}`;
const VIEWER_NOTE = 'Viewers can read stored AI results. An owner, admin or editor can generate new ones.';

async function open(page: Page, scenario: AiScenario, path: string) {
  const ai = await serveAiFixtures(page, projectId(), scenario);
  const seo = await serveSeoFixtures(page, projectId(), 'connected');
  await page.goto(`${base()}${path}`);
  return { ai, seo };
}

async function shoot(page: Page, name: string, project: string) {
  const dir = `${process.env.AI_SCREENSHOT_DIR ?? 'test-results/m5-ai'}/${project}`;
  mkdirSync(dir, { recursive: true });
  await expectNoPageOverflow(page, name);
  const size = page.viewportSize() ?? { width: 1280, height: 720 };
  await page.setViewportSize({ width: size.width, height: 2600 });
  await page.screenshot({ path: `${dir}/${name}.png` });
  await page.setViewportSize(size);
}

test('overview: a stored AI summary is labelled, cites evidence and shows model, date and limitations', async ({ page }, testInfo) => {
  const { ai } = await open(page, 'stored', '/seo');
  const panel = page.getByRole('region', { name: 'AI Business SEO Summary' });
  await expect(panel).toContainText('A focused running shoe shop');
  await expect(panel.getByText('AI-generated')).toBeVisible();
  await expect(panel).toContainText('Write a meta description for the homepage');
  await expect(panel.getByRole('list', { name: 'Evidence' }).first()).toBeVisible();
  await expect(panel).toContainText('Model: test-model');
  await expect(panel).toContainText('Prompt ai-v2');
  await expect(panel).toContainText('1 AI item was removed because the evidence did not support it.');
  await expect(panel.getByRole('note')).toHaveText(VIEWER_NOTE);
  await expect(panel.getByRole('button', { name: 'Regenerate' })).toBeDisabled();
  await panel.getByText(/Data limitations/).click();
  await expect(panel).toContainText('no previous period is available');
  await shoot(page, 'overview-summary-stored', testInfo.project.name);
  expect(ai.refused).toEqual([]);
});

test('overview: empty, not configured and error states are honest', async ({ page }, testInfo) => {
  const empty = await open(page, 'empty', '/seo');
  const panel = page.getByRole('region', { name: 'AI Business SEO Summary' });
  await expect(panel).toContainText('No AI summary has been generated for this project yet.');
  await expect(panel.getByRole('button', { name: 'Generate summary' })).toBeDisabled();
  await shoot(page, 'overview-summary-empty', testInfo.project.name);
  await empty.ai.stop();

  const disabled = await serveAiFixtures(page, projectId(), 'disabled');
  await page.reload();
  await expect(panel.getByRole('note')).toContainText('AI features are not configured on this server. Stored AI results remain available.');
  await shoot(page, 'overview-summary-disabled', testInfo.project.name);
  await disabled.stop();

  await serveAiFixtures(page, projectId(), 'error');
  await page.reload();
  await expect(panel).toContainText('The AI service failed.', { timeout: 30_000 });
  await expect(panel.getByRole('button', { name: 'Retry' })).toBeVisible();
  await shoot(page, 'overview-summary-error', testInfo.project.name);
});

test('action plan: proposal and tasks show an honest completion status and history; viewers cannot change them', async ({ page }, testInfo) => {
  const { ai } = await open(page, 'stored', '/action-plan');
  await expect(page.getByRole('heading', { name: 'Action Plan', level: 1 })).toBeVisible();
  const proposal = page.getByRole('region', { name: 'AI plan proposal' });
  await expect(proposal.getByRole('region', { name: 'Now' })).toContainText('Write a meta description for the homepage');
  await expect(proposal.getByRole('button', { name: 'Add to my tasks' })).toHaveCount(0);
  const tasks = page.getByRole('region', { name: 'Tasks' });
  await expect(tasks).toContainText('Add size guide links to product pages');
  await expect(tasks).toContainText('In progress');
  await expect(tasks.getByRole('button', { name: 'Mark done' })).toHaveCount(0);
  await tasks.getByRole('button', { name: /^Done/ }).click();
  await expect(tasks).toContainText('Done · not verified');
  await expect(tasks).toContainText('Asimply has not re-checked the live page');
  await tasks.getByRole('button', { name: 'History' }).click();
  await expect(tasks).toContainText('Suggested → Done · not verified');
  await shoot(page, 'action-plan-stored', testInfo.project.name);
  expect(ai.refused).toEqual([]);
});

test('action plan: empty state', async ({ page }, testInfo) => {
  await open(page, 'empty', '/action-plan');
  await expect(page.getByRole('region', { name: 'Tasks' })).toContainText('No open tasks.');
  await shoot(page, 'action-plan-empty', testInfo.project.name);
});

test('copilot: opens from the top bar with starter questions; a viewer cannot ask', async ({ page }, testInfo) => {
  const { ai } = await open(page, 'stored', '/seo');
  await page.getByRole('button', { name: 'Open the SEO Copilot' }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer.getByRole('heading', { name: 'SEO Copilot' })).toBeVisible();
  await expect(drawer).toContainText('What should I fix first on this website, and why?');
  await expect(drawer.getByRole('note')).toHaveText(VIEWER_NOTE);
  await expect(drawer.getByLabel('Your question')).toBeDisabled();
  await expect(drawer.getByRole('button', { name: 'Ask' })).toBeDisabled();
  await shoot(page, 'copilot-viewer', testInfo.project.name);
  expect(ai.refused).toEqual([]);
});

test('keywords: the AI strategy separates measured queries from AI suggestions', async ({ page }, testInfo) => {
  const { ai } = await open(page, 'stored', '/seo/keywords?view=strategy');
  await expect(page.getByRole('heading', { name: 'Keyword and content strategy' })).toBeVisible();
  await expect(page.getByText('running shoes', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('trail running shoes pune')).toBeVisible();
  await expect(page.getByText('AI-suggested · not measured')).toBeVisible();
  await expect(page.getByText('Measured · Search Console queries')).toBeVisible();
  await shoot(page, 'keywords-strategy', testInfo.project.name);
  expect(ai.refused).toEqual([]);
});
