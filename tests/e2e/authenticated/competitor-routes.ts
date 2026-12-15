import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';

// Answers this project's competitor reads (POST /rest/v1/rpc/competitor_*) and the competitors function's status with
// stored responses of the synthetic validation project (scripts/competitors-local.ts; the websites do not exist). Any
// other competitors action falls through to the read-only guard (support.ts), which refuses it. Nothing reaches a website or the database. Test-only.

type Stored = Record<'overview' | 'report' | 'changes' | 'site' | 'context', unknown> & { overview: { competitors: { id: string }[] } };
const STORED = JSON.parse(readFileSync('tests/fixtures/competitors/synthetic.json', 'utf8')) as Stored;
const ANSWERS: Record<string, unknown> = { competitor_overview: STORED.overview, competitor_report: STORED.report, competitor_change_list: STORED.changes,
  competitor_site: STORED.site, competitor_context: STORED.context };
export const COMPETITOR_ID = STORED.overview.competitors[0].id;

export async function serveCompetitorFixtures(page: Page, projectId: string) {
  await page.route('**/rest/v1/rpc/competitor_*', async (route) => {
    const args = route.request().postDataJSON() as Record<string, unknown> | null;
    const answer = ANSWERS[new URL(route.request().url()).pathname.split('/').pop() ?? ''];
    if (route.request().method() !== 'POST' || args?.p_project_id !== projectId || !answer) return route.fallback();
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) });
  });
  await page.route('**/functions/v1/competitors', async (route) => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const body = (route.request().postDataJSON() ?? {}) as { action?: string };
    if (body.action !== 'status') return route.fallback();
    return route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify({ success: true, enabled: true, verified: true }) });
  });
}
