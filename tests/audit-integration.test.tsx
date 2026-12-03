import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { WebsiteAudit } from '../src/features/audit/WebsiteAudit.tsx';
import { type WorkspaceContextValue, WorkspaceContext } from '../src/features/workspace/ProjectWorkspace.tsx';
import { queryKeys } from '../src/lib/api/queryKeys.ts';
import type { AnalysisRunsSummary } from '../src/lib/api/analysisApi.ts';
import { HOME_PAGE, LATEST_RUN, OLDER_RUN, PROJECT_ID, runs, summaries, workspace } from './fixtures/audit-fixtures.ts';
import { plainText, renderResolved } from './helpers/audit-render.ts';

// Renders the real Website Audit container (routing, URL state, run selection, tabs). Every audit query
// the components create is answered through the real API client by the fixture RPC double, so a
// component asking for the wrong inputs stays loading and the test fails. No network, no Clerk.
async function renderAudit(url: string, summary: AnalysisRunsSummary = summaries.settled, context: WorkspaceContextValue = workspace,
  seed?: (client: QueryClient) => void) {
  // gcTime Infinity: no garbage-collection timers that would keep the test process alive.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  client.setQueryData(queryKeys.analysisRuns(PROJECT_ID), summary);
  client.setQueryData(queryKeys.auditRun(PROJECT_ID, LATEST_RUN), runs.latest);
  client.setQueryData(queryKeys.auditRun(PROJECT_ID, OLDER_RUN), runs.older);
  seed?.(client);
  const html = await renderResolved(client, () => renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <WorkspaceContext.Provider value={context}>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path="/app/p/:projectId/audit" element={<WebsiteAudit />} />
            <Route path="/app/p/:projectId/audit/:tab" element={<WebsiteAudit />} />
          </Routes>
        </MemoryRouter>
      </WorkspaceContext.Provider>
    </QueryClientProvider>,
  ));
  const answered = client.getQueryCache().findAll({ queryKey: ['audit'] })
    .filter((query) => query.state.data !== undefined).map((query) => JSON.stringify(query.queryKey));
  client.clear();
  return { html, text: plainText(html), answered };
}

const base = `/app/p/${PROJECT_ID}/audit`;

test('Audit Overview shows the server counts of the positive-findings fixture', async () => {
  const { text, html } = await renderAudit(base);
  assert.match(text, /Website findings 6/);
  assert.match(text, /Critical 1/);
  assert.match(text, /High 1/);
  assert.match(text, /Medium 2/);
  assert.match(text, /Low 2/);
  assert.match(text, /Highest-priority findings/);
  assert.ok(text.indexOf('Page returned HTTP 503') < text.indexOf('Page title is missing'));
  assert.match(html, /aria-current="page"[^>]*>Audit Overview/);
  assert.doesNotMatch(text, /Canonical links|Structured data/, 'a homepage run lists only the categories it checks');
});

test('Issues tab sends the URL filters to the server and shows its exact counts', async () => {
  assert.match((await renderAudit(`${base}/issues`)).text, /6 of 6 findings/);
  const searched = (await renderAudit(`${base}/issues?q=missing`)).text;
  assert.match(searched, /2 of 6 findings/);
  const filtered = (await renderAudit(`${base}/issues?severity=medium&category=links`)).text;
  assert.match(filtered, /1 of 6 findings/);
  assert.match(filtered, /No internal links found/);
  assert.doesNotMatch(filtered, /Meta description is missing/);
  const none = (await renderAudit(`${base}/issues?severity=critical&category=headings`)).text;
  assert.match(none, /No findings match the selected filters/);
  assert.match((await renderAudit(`${base}/issues?source=limitations`)).text, /0 of 6 findings/, 'source filter: analysis limitations');
});

test('Issues tab sorts by severity by default and by title on request', async () => {
  const bySeverity = (await renderAudit(`${base}/issues`)).text;
  assert.ok(bySeverity.indexOf('Page returned HTTP 503') < bySeverity.indexOf('Little text content'));
  const byTitle = (await renderAudit(`${base}/issues?sort=title`)).text;
  assert.ok(byTitle.indexOf('Heading levels are skipped') < byTitle.indexOf('Page returned HTTP 503'));
});

test('Pages tab lists the analysed page with its finding count and stored values', async () => {
  const { text } = await renderAudit(`${base}/pages`);
  assert.match(text, /1 pages/);
  assert.match(text, /https:\/\/fixture\.example\/ No title found 503 90 0 3 6/);
});

// The drawers render in a portal (not part of static markup; their content is covered by audit-ui tests and
// the fixture E2E suite). Here: they request the right detail queries and nothing more.
test('a page drawer loads that page and its skipped-heading evidence, not the whole run', async () => {
  const { answered } = await renderAudit(`${base}/pages?page=${HOME_PAGE}`);
  assert.ok(answered.includes(JSON.stringify(queryKeys.auditPage(PROJECT_ID, LATEST_RUN, HOME_PAGE))), 'page detail');
  assert.ok(answered.some((key) => key.includes('"rule":["headings.level_skipped"]') && key.includes(`"page_id":"${HOME_PAGE}"`)),
    'one bounded lookup for the skipped-heading finding of this page');
  assert.ok(answered.includes(JSON.stringify(queryKeys.auditFinding(PROJECT_ID, LATEST_RUN, 'f0000005-0000-4000-8000-000000000005'))),
    'its evidence, from the finding detail contract');
});

test('a finding drawer loads that finding with its evidence', async () => {
  const id = 'f0000001-0000-4000-8000-000000000001';
  const { answered } = await renderAudit(`${base}/issues?finding=${id}`);
  assert.ok(answered.includes(JSON.stringify(queryKeys.auditFinding(PROJECT_ID, LATEST_RUN, id))));
});

test('Analysis History lists every lifecycle state with durations and only offers results for successes', async () => {
  const { text } = await renderAudit(`${base}/history`);
  assert.match(text, /#dddddddd Homepage only failed FIRECRAWL_TIMEOUT/i, 'badge text is capitalised by CSS');
  assert.match(text, /48\.0 s/);
  assert.match(text, /#bbbbbbbb Latest Homepage only Completed/);
  assert.match(text, /6\.0 s/);
  assert.match(text, /No results/);
  // Table (xl and up) and cards (below xl) are both in the markup; CSS shows one. Each offers it once.
  assert.equal((text.match(/View results of #cccccccc/g) ?? []).length, 2, 'only the older success offers View results');
  assert.doesNotMatch(text, /View results of #(bbbbbbbb|dddddddd)/, 'not for the viewed run or the failed run');
});

test('selecting a previous run shows its own immutable results with a way back', async () => {
  const { text } = await renderAudit(`${base}?run=${OLDER_RUN}`);
  assert.match(text, /Viewing a historical analysis #cccccccc/);
  assert.match(text, /Return to latest/);
  assert.match(text, /No issues were detected by the implemented homepage checks/);
  const pages = (await renderAudit(`${base}/pages?run=${OLDER_RUN}`)).text;
  assert.match(pages, /Fixture website — Studio 200 410 4 1 0/);
});

test('latest results stay visible while a new analysis runs, and after a failed one', async () => {
  const active = await renderAudit(base, summaries.active);
  assert.match(active.text, /A new analysis is running\. The results below are from the previous successful analysis/);
  assert.match(active.html, /data-state="current"/);
  assert.match(active.text, /Website findings 6/);
  const failed = (await renderAudit(base, summaries.failed)).text;
  assert.match(failed, /The latest analysis failed/);
  assert.match(failed, /Previous successful results are still shown below/);
  assert.match(failed, /Retry analysis/);
  assert.match(failed, /Website findings 6/);
});

test('a run ID that belongs to another project or tenant shows nothing', async () => {
  const foreign = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
  const { text } = await renderAudit(`${base}?run=${foreign}`, summaries.settled, workspace,
    (client) => client.setQueryData(queryKeys.auditRun(PROJECT_ID, foreign), null));
  assert.match(text, /Analysis not available/);
  assert.doesNotMatch(text, /Website findings/);
});

test('a project with no analysis offers to start one and shows no metrics', async () => {
  const { text } = await renderAudit(base, summaries.empty);
  assert.match(text, /No analysis yet/);
  assert.match(text, /Start analysis/);
  assert.doesNotMatch(text, /Website findings/);
});

test('a viewer can read results but cannot start an analysis', async () => {
  const { html } = await renderAudit(base, summaries.settled, { ...workspace, role: 'viewer' });
  assert.match(html, /Website findings/);
  assert.doesNotMatch(html, /Run again|Run analysis|Start analysis/);
});
