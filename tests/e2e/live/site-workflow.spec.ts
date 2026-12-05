import { execFileSync } from 'node:child_process';
import { expect, type Page, test } from '@playwright/test';

// M4.9 live workflow (opt-in, never part of the default suite): the signed-in test user goes from onboarding to two
// full-site analyses and a comparison, through the real app, the local Edge Functions, the Inngest Dev Server and the
// REAL Firecrawl API (it spends provider credits). Run only with LIVE_SITE_WORKFLOW=1 and the setup in
// docs/testing/live-site-workflow.md (ANALYSIS_SITE_SCOPE=local for the functions, VITE_SITE_ANALYSIS=local for the build).
//
// Ownership: the team site LIVE_SITE_URL already publishes one verification meta tag. A new project gets a new random
// token, and this test cannot edit the team site, so it assigns the published token to the new pending challenge
// (service role, local stack only). That step stands in for "the owner publishes the token"; verification itself is
// the real verify-site check of the live page.
test.skip(process.env.LIVE_SITE_WORKFLOW !== '1', 'Live workflow runs only with LIVE_SITE_WORKFLOW=1 (spends Firecrawl credits).');
test.setTimeout(20 * 60_000);

const SITE = process.env.LIVE_SITE_URL ?? 'https://mafazstudios.netlify.app/';

function localServiceRole(): { url: string; key: string } {
  const output = execFileSync('supabase', ['status', '-o', 'env'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const value = (name: string) => output.match(new RegExp(`^${name}="?([^"\\r\\n]+)"?`, 'm'))?.[1] ?? '';
  const url = value('API_URL');
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url)) throw new Error('The live workflow writes only to a local stack.');
  return { url, key: value('SERVICE_ROLE_KEY') };
}

async function publishedToken(): Promise<string> {
  const html = await (await fetch(SITE)).text();
  const token = html.match(/<meta[^>]+name="asimply-site-verification"[^>]+content="([^"]+)"/)?.[1];
  if (!token) throw new Error('The team site publishes no verification meta tag.');
  return token;
}

async function assignPublishedToken(projectId: string, token: string) {
  const { url, key } = localServiceRole();
  const response = await fetch(`${url}/rest/v1/site_verifications?project_id=eq.${projectId}&status=eq.pending&method=eq.html_meta`, {
    method: 'PATCH', headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json', prefer: 'return=representation' },
    body: JSON.stringify({ token }),
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toHaveLength(1);
}

/** Waits until the latest analysis has finished (status line of the audit header), reloading as a user would. */
async function waitForFinishedRun(page: Page) {
  const status = page.getByRole('status').filter({ hasText: /analysis|Not analysed/ }).first();
  await expect(async () => {
    await page.reload();
    await expect(status).toHaveText(/Up to date with the latest successful analysis|Latest analysis failed/, { timeout: 5_000 });
  }).toPass({ timeout: 8 * 60_000, intervals: [5_000] });
  await expect(status).toHaveText('Up to date with the latest successful analysis');
}

test('onboarding → verification → business context → full-site analysis ×2 → all tabs → comparison', async ({ page }) => {
  const token = await publishedToken();
  await page.goto('/onboarding?mode=new-organization');
  await page.getByLabel('Organization name').fill(`M4.9 live ${new Date().toISOString().slice(0, 16)}`);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Website label').fill('Team site');
  await page.getByLabel('Website URL').fill(SITE);
  await page.getByRole('button', { name: 'Continue to verification' }).click();

  await page.getByRole('radio', { name: 'HTML meta tag' }).click();
  await expect(page.getByText('asimply-site-verification')).toBeVisible();
  const projectId = new URL(page.url()).searchParams.get('project') ?? '';
  expect(projectId).toMatch(/^[0-9a-f-]{36}$/);
  await assignPublishedToken(projectId, token);
  await page.getByRole('button', { name: 'Verify ownership' }).click();
  await expect(page.getByText('Business context', { exact: true }).first()).toBeVisible({ timeout: 30_000 });

  await page.getByLabel('Industry').fill('App and web development studio');
  await page.getByLabel('Target locations (comma-separated)').fill('India');
  await page.getByLabel('Main products or services (comma-separated)').fill('Web development, App development');
  await page.getByLabel('Target audience').fill('Small businesses and startups');
  await page.getByRole('button', { name: 'Save and start analysis' }).click();
  await expect(page).toHaveURL(new RegExp(`/app/p/${projectId}`));

  // The onboarding homepage analysis, then two full-site analyses from the Website Audit.
  await page.goto(`/app/p/${projectId}/audit`);
  await waitForFinishedRun(page);
  for (const round of [1, 2]) {
    await page.getByRole('button', { name: 'Analyse full site' }).click();
    await expect(page.getByText('A new analysis is running.')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('list').filter({ hasText: /Discovering|Fetching|Checking/ }).first()).toBeVisible();
    await waitForFinishedRun(page);
    await expect(page.getByText('Full site').first(), `round ${round}`).toBeVisible();
  }

  for (const tab of ['Audit Overview', 'Issues', 'Pages', 'Links', 'Indexability', 'Analysis History']) {
    await page.getByRole('link', { name: tab, exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: /Could not/ })).toHaveCount(0);
  }
  await page.getByRole('link', { name: /^Compare with previous/ }).filter({ visible: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Compare analyses' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Findings by comparison class' }).getByRole('listitem')).toHaveCount(7);
  console.log(JSON.stringify({ projectId, compareUrl: page.url() }));
});
