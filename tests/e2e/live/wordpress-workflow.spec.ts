import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { request } from 'node:http';
import { expect, type Locator, type Page, test } from '@playwright/test';

// M6 WordPress workflow (opt-in, never part of the default suite): the signed-in test user, an owner of the local
// validation organization, connects the two local WordPress test sites (Yoast SEO and Rank Math), creates a task from a
// real Website Audit finding, proposes, approves and applies a value through the real wordpress Edge Function, Inngest
// worker and Asimply Connector, and rolls it back. Every public page is also read independently here, outside Asimply.
// Failure paths: invalid password, an Author account, two applies at once, an edit in WordPress before apply (conflict)
// and after apply (rollback refused), a silent SEO plugin and a revoked Application Password.
// Setup: docs/testing/wordpress-local.md (test sites, seed, `npm run dev:backend -- --wordpress-local`).
test.skip(process.env.WORDPRESS_WORKFLOW !== '1', 'WordPress workflow runs only with WORDPRESS_WORKFLOW=1 (local test sites).');
test.describe.configure({ mode: 'serial' });
test.setTimeout(6 * 60_000);

type Site = { key: 'yoast' | 'rankmath'; project: string; port: number; plugin: string };
const SITES: Site[] = [
  { key: 'yoast', project: '6d700000-0000-4000-8000-0000000000a1', port: 8081, plugin: 'Yoast SEO' },
  { key: 'rankmath', project: '6d700000-0000-4000-8000-0000000000a2', port: 8082, plugin: 'Rank Math' },
];
/** Outside test-results (which every Playwright run empties); git-ignored with the generated credentials. */
const SHOTS = 'tests/wordpress/.local/screenshots';
mkdirSync(SHOTS, { recursive: true });

type Credentials = { editor: { username: string; password: string }; author: { username: string; password: string }; pages: Record<string, number> };
const credentials = (site: Site): Credentials => JSON.parse(readFileSync(`tests/wordpress/.local/${site.key}.json`, 'utf8'));

function localServiceRole(): { url: string; key: string } {
  const output = execFileSync('supabase', ['status', '-o', 'env'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const value = (name: string) => output.match(new RegExp(`^${name}="?([^"\\r\\n]+)"?`, 'm'))?.[1] ?? '';
  const url = value('API_URL');
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url)) throw new Error('This workflow reads only a local stack.');
  return { url, key: value('SERVICE_ROLE_KEY') };
}

/** A finding of the seeded audit for one page (read with the service role, local stack only). */
async function findingFor(site: Site, path: string): Promise<{ id: string; runId: string }> {
  const { url, key } = localServiceRole();
  const pages = await (await fetch(`${url}/rest/v1/analysis_pages?project_id=eq.${site.project}&url=eq.${encodeURIComponent(`http://${site.key}.wp.test${path}`)}&select=id,run_id`,
    { headers: { apikey: key, authorization: `Bearer ${key}` } })).json() as { id: string; run_id: string }[];
  const findings = await (await fetch(`${url}/rest/v1/analysis_findings?page_id=eq.${pages[0].id}&rule_id=like.metadata.*&select=id`,
    { headers: { apikey: key, authorization: `Bearer ${key}` } })).json() as { id: string }[];
  expect(findings.length, `a metadata finding for ${path}`).toBeGreaterThan(0);
  return { id: findings[0].id, runId: pages[0].run_id };
}

/** WP-CLI on a test site: stands in for a person working in wp-admin. */
function wp(site: Site, ...args: string[]): string {
  return execFileSync('docker', ['compose', '-f', 'tests/wordpress/docker-compose.yml', 'run', '--rm', '-T', `cli-${site.key}`, 'wp', ...args],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}
/** Removes the field's value (the SEO plugin's default applies); nothing to remove is fine. */
function clearMeta(site: Site, postId: string) {
  try {
    wp(site, 'post', 'meta', 'delete', postId, metaKey(site));
  } catch { /* not set */ }
}
const metaKey = (site: Site) => (site.key === 'yoast' ? '_yoast_wpseo_metadesc' : 'rank_math_description');

/** The public page as any visitor gets it, read outside Asimply. */
function publicDescription(site: Site, path: string): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: site.port, path, headers: { host: `${site.key}.wp.test`, 'cache-control': 'no-cache' } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const html = Buffer.concat(chunks).toString('utf8');
        const match = html.match(/<meta name="description" content="([^"]*)"/);
        resolve(match ? match[1].replace(/&amp;/g, '&').replace(/&#039;/g, "'").replace(/&quot;/g, '"') : null);
      });
    });
    req.on('error', reject);
    req.end();
  });
}

const settingsPath = (site: Site) => `/app/p/${site.project}/settings/integrations`;
const wordpressRow = (page: Page) => page.getByRole('listitem', { name: 'WordPress' });

async function connect(page: Page, username: string, password: string) {
  await page.getByRole('button', { name: /^(Connect WordPress|Reconnect)$/ }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Connect WordPress' });
  await dialog.getByLabel('WordPress username').fill(username);
  await dialog.getByLabel('Application Password').fill(password);
  await dialog.getByRole('button', { name: 'Connect WordPress' }).click();
  return dialog;
}

/** Calls the wordpress Edge Function as the signed-in user (for the double-submit check the UI itself prevents). */
async function callWordpress(page: Page, body: Record<string, unknown>): Promise<{ status: number; code: string | null }> {
  const url = `${process.env.E2E_LOCAL_SUPABASE_URL}/functions/v1/wordpress`;
  const apikey = process.env.E2E_LOCAL_SUPABASE_KEY ?? '';
  return page.evaluate(async ({ url, apikey, body }) => {
    const token = await (window as unknown as { Clerk: { session: { getToken: () => Promise<string> } } }).Clerk.session.getToken();
    const response = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, apikey, 'content-type': 'application/json' },
      body: JSON.stringify(body) });
    const json = await response.json().catch(() => null) as { error?: { code?: string } } | null;
    return { status: response.status, code: json?.error?.code ?? null };
  }, { url, apikey, body });
}

async function openTaskFromFinding(page: Page, site: Site, path: string): Promise<string> {
  const finding = await findingFor(site, path);
  await page.goto(`/app/p/${site.project}/audit/issues?run=${finding.runId}&finding=${finding.id}`);
  const create = page.getByRole('button', { name: 'Create task' });
  const view = page.getByRole('link', { name: 'View task' });
  await expect(create.or(view)).toBeVisible({ timeout: 20_000 });
  if (await create.isVisible()) await create.click();
  await view.click();
  await expect(page).toHaveURL(/[?&]task=/);
  return new URL(page.url()).searchParams.get('task') ?? '';
}

const statusTitle = (page: Page | Locator, label: string | RegExp) => page.getByRole('status').filter({ hasText: label }).first();

for (const site of SITES) {
  test(`${site.plugin}: connect, create from a finding, propose, approve, apply, verify, roll back`, async ({ page }) => {
    const creds = credentials(site);
    const original = await publicDescription(site, '/about-us/');
    await page.goto(settingsPath(site));
    await expect(wordpressRow(page)).toBeVisible({ timeout: 20_000 });
    if (await wordpressRow(page).getByRole('button', { name: 'Disconnect' }).isVisible()) {
      await wordpressRow(page).getByRole('button', { name: 'Disconnect' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();
    }
    await page.screenshot({ path: `${SHOTS}/${site.key}-01-not-connected.png`, fullPage: true });

    // Invalid password, then an Author account: refused, nothing stored.
    // Each refusal must come from the intended check with the site reachable, not from any failure.
    let dialog = await connect(page, creds.editor.username, 'aaaa bbbb cccc dddd eeee ffff');
    await expect(dialog.getByText(/Nothing was stored/)).toBeVisible({ timeout: 30_000 });
    const checks = () => dialog.getByRole('list', { name: 'Connection checks' });
    await expect(checks()).toContainText('The site answered.');
    await expect(checks()).toContainText('WordPress did not accept the username and Application Password');
    await page.screenshot({ path: `${SHOTS}/${site.key}-02-invalid-password.png`, fullPage: true });
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    dialog = await connect(page, creds.author.username, creds.author.password);
    await expect(dialog.getByText(/Nothing was stored/)).toBeVisible({ timeout: 30_000 });
    await expect(checks()).toContainText('The site answered.');
    await expect(checks()).toContainText(/Editor role/);
    await page.screenshot({ path: `${SHOTS}/${site.key}-03-author-refused.png`, fullPage: true });
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    // The Editor account connects; the SEO plugin is detected.
    dialog = await connect(page, creds.editor.username, creds.editor.password);
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await expect(wordpressRow(page)).toContainText(site.plugin, { timeout: 15_000 });
    await expect(wordpressRow(page)).toContainText(/Connected/);
    await page.screenshot({ path: `${SHOTS}/${site.key}-04-connected.png`, fullPage: true });

    // A task from the Website Audit finding for /about-us/ (meta description is short).
    const taskId = await openTaskFromFinding(page, site, '/about-us/');
    const panel = page.getByRole('dialog');
    await expect(panel.getByText(/Read from WordPress/)).toBeVisible({ timeout: 30_000 });
    await expect(panel.getByText('About our studio.').first()).toBeVisible();
    const value = `Asimply ${site.key} test: a small studio building fast, accessible websites for local businesses.`;
    await panel.locator(`#proposed-${taskId}`).fill(value);
    await page.screenshot({ path: `${SHOTS}/${site.key}-05-proposed.png`, fullPage: true });
    await panel.getByRole('button', { name: 'Save proposed value' }).click();
    await expect(statusTitle(panel, 'Awaiting approval')).toBeVisible({ timeout: 15_000 });
    expect(await publicDescription(site, '/about-us/'), 'nothing changes before approval').toBe(original);
    await panel.getByRole('button', { name: 'Approve this value' }).click();
    await expect(statusTitle(panel, /^Approved/)).toBeVisible({ timeout: 15_000 });
    expect(await publicDescription(site, '/about-us/'), 'nothing changes on approval alone').toBe(original);
    await page.screenshot({ path: `${SHOTS}/${site.key}-06-approved.png`, fullPage: true });

    // Two applies at once (a double submit): exactly one starts a write.
    const revision = 1;
    const both = await Promise.all([
      callWordpress(page, { action: 'task_apply', projectId: site.project, taskId, revision }),
      callWordpress(page, { action: 'task_apply', projectId: site.project, taskId, revision }),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(both.find((r) => r.status === 409)?.code).toBe('INVALID_TRANSITION');
    await page.reload(); // the applies were sent outside the panel's own buttons

    // The worker applies, then checks the public page.
    await expect(statusTitle(panel, 'Verified')).toBeVisible({ timeout: 90_000 });
    expect(await publicDescription(site, '/about-us/'), 'the public page shows the new value (read outside Asimply)').toBe(value);
    expect(wp(site, 'post', 'meta', 'get', String(creds.pages.about), metaKey(site))).toBe(value);
    await page.screenshot({ path: `${SHOTS}/${site.key}-07-verified.png`, fullPage: true });
    await expect(panel.getByText(/Approved/).first()).toBeVisible();
    await panel.getByRole('heading', { name: /History|Activity/ }).first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/${site.key}-08-history.png`, fullPage: true });

    // Roll back: confirm, restored on the public page.
    await panel.getByRole('button', { name: 'Roll back' }).click();
    await page.getByRole('alertdialog').or(page.getByRole('dialog').last()).getByRole('button', { name: /Roll back/ }).last().click();
    await expect(statusTitle(panel, 'Rolled back')).toBeVisible({ timeout: 90_000 });
    expect(await publicDescription(site, '/about-us/'), 'the original value is back on the public page').toBe(original);
    expect(wp(site, 'post', 'meta', 'get', String(creds.pages.about), metaKey(site))).toBe('About our studio.');
    await page.screenshot({ path: `${SHOTS}/${site.key}-09-rolled-back.png`, fullPage: true });
  });
}

test('Yoast SEO: an edit in WordPress before apply is a conflict; after apply it blocks the rollback', async ({ page }) => {
  const site = SITES[0];
  const creds = credentials(site);
  const contact = String(creds.pages.contact);
  clearMeta(site, contact);

  const taskId = await openTaskFromFinding(page, site, '/contact/');
  const panel = page.getByRole('dialog');
  await expect(panel.getByText(/Read from WordPress/)).toBeVisible({ timeout: 30_000 });
  await panel.locator(`#proposed-${taskId}`).fill('Write to our studio for a free consultation about your website.');
  await panel.getByRole('button', { name: 'Save proposed value' }).click();
  await panel.getByRole('button', { name: 'Approve this value' }).click();
  await expect(statusTitle(panel, /^Approved/)).toBeVisible({ timeout: 15_000 });

  // Someone edits the description in wp-admin after the approval.
  wp(site, 'post', 'meta', 'update', contact, metaKey(site), 'Edited by a person in wp-admin.');
  await panel.getByRole('button', { name: 'Apply to WordPress' }).click();
  await expect(statusTitle(panel, 'Conflict')).toBeVisible({ timeout: 90_000 });
  expect(wp(site, 'post', 'meta', 'get', contact, metaKey(site)), 'the person’s edit is not overwritten').toBe('Edited by a person in wp-admin.');
  await page.screenshot({ path: `${SHOTS}/yoast-10-conflict.png`, fullPage: true });

  // A new proposal from what the site shows now, applied; then another edit blocks the rollback.
  await page.reload();
  await expect(panel.getByText('Edited by a person in wp-admin.').first()).toBeVisible({ timeout: 30_000 });
  await panel.locator(`#proposed-${taskId}`).fill('Write to our studio for a free website consultation.');
  await panel.getByRole('button', { name: 'Save proposed value' }).click();
  await panel.getByRole('button', { name: 'Approve this value' }).click();
  await panel.getByRole('button', { name: 'Apply to WordPress' }).click();
  await expect(statusTitle(panel, 'Verified')).toBeVisible({ timeout: 90_000 });
  wp(site, 'post', 'meta', 'update', contact, metaKey(site), 'Edited again after Asimply.');
  await panel.getByRole('button', { name: 'Roll back' }).click();
  await page.getByRole('alertdialog').or(page.getByRole('dialog').last()).getByRole('button', { name: /Roll back/ }).last().click();
  await expect(panel.getByText(/was not rolled back|Rollback refused/).first()).toBeVisible({ timeout: 30_000 });
  expect(wp(site, 'post', 'meta', 'get', contact, metaKey(site)), 'the later edit is kept').toBe('Edited again after Asimply.');
  expect(await publicDescription(site, '/contact/')).toBe('Edited again after Asimply.');
  await page.screenshot({ path: `${SHOTS}/yoast-11-rollback-refused.png`, fullPage: true });
  clearMeta(site, contact);
});

test('Rank Math: a silent SEO plugin keeps tasks manual; a revoked Application Password requires reconnecting', async ({ page }) => {
  const site = SITES[1];
  await page.goto(settingsPath(site));
  await expect(wordpressRow(page)).toContainText(/Connected/, { timeout: 20_000 });

  wp(site, 'option', 'delete', 'rank_math_registration_skip');
  try {
    await wordpressRow(page).getByRole('button', { name: 'Test again' }).click();
    await expect(wordpressRow(page)).toContainText(/setup wizard/, { timeout: 30_000 });
    await page.screenshot({ path: `${SHOTS}/rankmath-12-silent-plugin.png`, fullPage: true });
  } finally {
    wp(site, 'option', 'update', 'rank_math_registration_skip', '1');
  }
  await wordpressRow(page).getByRole('button', { name: 'Test again' }).click();
  await expect(wordpressRow(page)).not.toContainText(/setup wizard/, { timeout: 30_000 });

  // The Application Password is revoked in WordPress: the next test deletes the stored secret.
  const uuids = wp(site, 'user', 'application-password', 'list', 'asimply', '--field=uuid').split(/\s+/).filter(Boolean);
  for (const uuid of uuids) wp(site, 'user', 'application-password', 'delete', 'asimply', uuid);
  await wordpressRow(page).getByRole('button', { name: 'Test again' }).click();
  await expect(wordpressRow(page).getByRole('button', { name: 'Reconnect' })).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: `${SHOTS}/rankmath-13-reauth-required.png`, fullPage: true });
});
