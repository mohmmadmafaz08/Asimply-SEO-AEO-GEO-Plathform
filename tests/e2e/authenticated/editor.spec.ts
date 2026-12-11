import { expect, type Page, test } from '@playwright/test';
import { actAs, serveEditorAi } from './editor-routes';
import { serveSeoFixtures } from './seo-routes';
import { projectId, useSignedInWorkspace } from './support';

// What an editor or owner can do, in the real app: generate, ask, save, edit and manage tasks, and verify a website.
// The role and the backend are simulated in the browser (editor-routes.ts). No provider call and no database write.
useSignedInWorkspace();

const TOKEN = 'example-token-'.repeat(3);
const app = (path: string) => `/app/p/${projectId()}${path}`;

async function openAsEditor(page: Page, path: string, generated: string[] = []) {
  await actAs(page, 'editor');
  await serveSeoFixtures(page, projectId(), 'connected');
  const ai = await serveEditorAi(page, projectId(), { generated });
  await page.goto(app(path));
  return ai;
}

test('summary: generates only on request, explains a refusal, and survives a reload', async ({ page }) => {
  const ai = await openAsEditor(page, '/seo');
  const panel = page.getByRole('region', { name: 'AI Business SEO Summary' });
  await expect(panel).toContainText('No AI summary has been generated for this project yet.');
  expect(ai.calls).not.toContain('generate');
  ai.fail('AI_LIMIT', 'The daily AI limit for this project is reached.');
  await panel.getByRole('button', { name: 'Generate summary' }).click();
  await expect(panel.getByRole('alert')).toContainText('The daily AI limit for this project is reached.');
  await panel.getByRole('button', { name: 'Generate summary' }).click();
  await expect(panel).toContainText('A focused running shoe shop');
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await page.reload();
  await expect(panel).toContainText('A focused running shoe shop');
  expect(ai.calls.filter((call) => call === 'generate')).toHaveLength(2);
});

test('copilot: asks, shows the cited answer, keeps the conversation and starts a new one', async ({ page }) => {
  await openAsEditor(page, '/seo');
  await page.getByRole('button', { name: 'Open the SEO Copilot' }).click();
  const drawer = page.getByRole('dialog');
  await drawer.getByRole('button', { name: /What should I fix first/ }).click();
  await drawer.getByRole('button', { name: 'Ask', exact: true }).click();
  const conversation = drawer.getByRole('list', { name: 'Conversation' });
  await expect(conversation).toContainText('Start with the homepage description.');
  await expect(conversation.getByRole('list', { name: 'Evidence' })).toBeVisible();
  await expect(drawer.getByLabel('Your question')).toHaveValue('');
  await drawer.getByRole('button', { name: 'New', exact: true }).click();
  await expect(conversation).toHaveCount(0);
  await drawer.getByLabel('Conversation', { exact: true }).selectOption({ index: 1 });
  await expect(conversation).toContainText('Start with the homepage description.');
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
});

test('optimizer: an edited suggestion is saved, edited again, kept after a reload and dismissed', async ({ page }) => {
  const ai = await openAsEditor(page, '/seo/pages');
  await page.getByRole('list', { name: 'Pages' }).getByRole('button', { name: /example\/running-shoes/ }).click();
  const drawer = page.getByRole('dialog');
  await drawer.getByRole('button', { name: 'Suggest improvements' }).click();
  const proposed = drawer.getByLabel('Proposed (editable)');
  await expect(proposed).toHaveValue('Running shoes for every distance');
  await drawer.getByRole('button', { name: 'Use “Running shoes in Pune”' }).click();
  await expect(proposed).toHaveValue('Running shoes in Pune');
  await proposed.fill('Running shoes, fitted in store');
  ai.fail('INTERNAL_ERROR', 'The suggestion could not be stored.');
  await drawer.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(drawer.getByRole('alert')).toContainText('The suggestion could not be stored.');
  await expect(proposed).toHaveValue('Running shoes, fitted in store');
  await drawer.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(drawer.getByText('Saved to suggestions')).toBeVisible();

  await page.goto(app('/action-plan'));
  const saved = page.getByRole('region', { name: 'Saved AI suggestions and briefs' });
  await expect(saved).toContainText('Running shoes, fitted in store');
  await expect(saved).toContainText('Asimply does not change your website');
  await saved.getByRole('button', { name: 'Edit' }).click();
  await saved.getByLabel('Edit the suggestion').fill('Running shoes, fitted by experts');
  await saved.getByRole('button', { name: 'Save changes' }).click();
  await expect(saved.getByLabel('Edit the suggestion')).toHaveCount(0);
  await page.reload();
  await expect(saved).toContainText('Running shoes, fitted by experts');
  await saved.getByRole('button', { name: 'Dismiss' }).click();
  await expect(saved).toContainText('Nothing saved yet.');
});

test('strategy: builds, and a saved brief appears in the Action Plan', async ({ page }) => {
  await openAsEditor(page, '/seo/keywords?view=strategy');
  await page.getByRole('button', { name: 'Build strategy' }).click();
  await expect(page.getByText('AI-suggested · not measured')).toBeVisible();
  await page.getByRole('button', { name: 'Save brief' }).click();
  await expect(page.getByRole('button', { name: 'Saved (see Action Plan)' })).toBeDisabled();
  await page.goto(app('/action-plan'));
  await expect(page.getByRole('region', { name: 'Saved AI suggestions and briefs' })).toContainText('How to choose running shoes');
});

test('action plan: proposed and manual tasks are added, edited, completed without claiming verification, and persist', async ({ page }) => {
  await openAsEditor(page, '/action-plan');
  await page.getByRole('button', { name: 'Generate plan' }).click();
  await page.getByRole('button', { name: 'Add to my tasks' }).click();
  await expect(page.getByRole('button', { name: 'Added', exact: true })).toBeDisabled();
  const tasks = page.getByRole('region', { name: 'Tasks' });
  await tasks.getByRole('button', { name: 'Add a task' }).click();
  await tasks.getByLabel('Title').fill('Link the size guide');
  await tasks.getByLabel('What to do').fill('Add the link to product pages.');
  await tasks.getByRole('button', { name: 'Add task' }).click();
  const task = tasks.getByRole('listitem').filter({ hasText: 'Link the size guide' });
  await task.getByRole('button', { name: 'Edit' }).click();
  const form = tasks.getByRole('listitem').filter({ has: page.getByLabel('Notes') });
  await form.getByLabel('Notes').fill('Ask the shop team');
  await form.getByLabel('Priority').selectOption('high');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(task).toContainText('High');
  await task.getByRole('button', { name: 'Start' }).click();
  await expect(task).toContainText('In progress');
  await task.getByRole('button', { name: 'Mark done' }).click();
  await expect(task).toHaveCount(0);

  await page.reload();
  await expect(tasks.getByRole('button', { name: 'Open 1' })).toBeVisible();
  await tasks.getByRole('button', { name: 'Done 1' }).click();
  await expect(task).toContainText('Done · not verified');
  await task.getByRole('button', { name: 'History' }).click();
  await expect(task).toContainText('In progress → Done · not verified');
});

test('onboarding: a failed token request never shows the previous method\'s token; a failed check can be retried', async ({ page }) => {
  await actAs(page, 'owner');
  await page.route('**/rest/v1/projects*', async (route) => {
    const response = await route.fetch();
    const rows = (await response.json()) as Record<string, unknown>[];
    return route.fulfill({ response, json: rows.map((row) => (row.id === projectId()
      ? { ...row, verification_status: 'pending', verified_at: null, verification_method: 'html_meta' } : row)) });
  });
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
  await page.route(/\/functions\/v1\/(create-verification|verify-site)/, (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const body = request.postDataJSON() as { method?: string };
    if (request.url().includes('verify-site') || body.method === 'dns_txt') {
      return route.fulfill({ status: 500, headers: cors, json: { success: false, error: { code: 'TEST', message: 'The check did not succeed.' } } });
    }
    return route.fulfill({ status: 200, headers: cors, json: { challenge: { id: '99999999-9999-4999-8999-999999999999', projectId: projectId(),
      method: body.method, token: TOKEN, status: 'pending', attempts: 0, expiresAt: '2026-12-31T00:00:00Z', createdAt: '2026-12-11T00:00:00Z' } } });
  });
  await page.goto(app('/overview'));
  await expect(page).toHaveURL(/\/onboarding\?project=/);
  await expect(page.getByRole('heading', { level: 1, name: 'Verify website ownership' })).toBeVisible();
  await expect(page.getByText(`content="${TOKEN}"`)).toBeVisible();
  const check = page.getByRole('button', { name: 'Verify ownership' });
  await check.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Ownership is not verified' })).toBeVisible();
  await expect(check).toBeEnabled();
  await page.getByRole('radio', { name: 'DNS TXT record' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByText(TOKEN)).toHaveCount(0);
  await expect(check).toBeDisabled();
});
