import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { WebsiteAudit } from '../src/features/audit/WebsiteAudit.tsx';
import { WorkspaceContext } from '../src/features/workspace/ProjectWorkspace.tsx';
import { queryKeys } from '../src/lib/api/queryKeys.ts';
import type { AnalysisRunsSummary } from '../src/lib/api/analysisApi.ts';
import {
  bounded, historyRuns, LATEST_RUN, latestFindings, latestPages, OLDER_RUN, olderPages, PROJECT_ID, runs, summaries, workspace,
} from './fixtures/audit-fixtures.ts';

// Renders the real Website Audit container (routing, URL state, run selection, tabs)
// from a pre-seeded query cache. No network, no Clerk, synthetic fixtures only.
function renderAudit(url: string, summary: AnalysisRunsSummary = summaries.settled, seed?: (client: QueryClient) => void) {
  // gcTime Infinity: no garbage-collection timers that would keep the test process alive.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  client.setQueryData(queryKeys.analysisRuns(PROJECT_ID), summary);
  client.setQueryData(queryKeys.auditRun(PROJECT_ID, LATEST_RUN), runs.latest);
  client.setQueryData(queryKeys.auditRun(PROJECT_ID, OLDER_RUN), runs.older);
  client.setQueryData(queryKeys.runFindings(PROJECT_ID, LATEST_RUN), bounded(latestFindings));
  client.setQueryData(queryKeys.runPages(PROJECT_ID, LATEST_RUN), bounded(latestPages));
  client.setQueryData(queryKeys.runFindings(PROJECT_ID, OLDER_RUN), bounded([]));
  client.setQueryData(queryKeys.runPages(PROJECT_ID, OLDER_RUN), bounded(olderPages));
  client.setQueryData(queryKeys.runHistory(PROJECT_ID), { pages: [{ runs: historyRuns, hasMore: false }], pageParams: [null] });
  seed?.(client);
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <WorkspaceContext.Provider value={workspace}>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path="/app/p/:projectId/audit" element={<WebsiteAudit />} />
            <Route path="/app/p/:projectId/audit/:tab" element={<WebsiteAudit />} />
          </Routes>
        </MemoryRouter>
      </WorkspaceContext.Provider>
    </QueryClientProvider>,
  );
  client.clear();
  return { html, text: html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ') };
}

const base = `/app/p/${PROJECT_ID}/audit`;

test('Audit Overview shows metrics that match the positive-findings fixture', () => {
  const { text, html } = renderAudit(base);
  assert.match(text, /Total findings 6/);
  assert.match(text, /Critical 1/);
  assert.match(text, /High 1/);
  assert.match(text, /Medium 2/);
  assert.match(text, /Low 2/);
  assert.match(text, /Highest-priority findings/);
  assert.ok(text.indexOf('Page returned HTTP 503') < text.indexOf('Page title is missing'));
  assert.match(html, /aria-current="page"[^>]*>Audit Overview/);
});

test('Issues tab applies search, severity and category filters from the URL', () => {
  assert.match(renderAudit(`${base}/issues`).text, /6 of 6 findings/);
  const searched = renderAudit(`${base}/issues?q=missing`).text;
  assert.match(searched, /2 of 6 findings/);
  const filtered = renderAudit(`${base}/issues?severity=medium&category=links`).text;
  assert.match(filtered, /1 of 6 findings/);
  assert.match(filtered, /No internal links found/);
  assert.doesNotMatch(filtered, /Meta description is missing/);
  const none = renderAudit(`${base}/issues?severity=critical&category=headings`).text;
  assert.match(none, /No findings match the selected filters/);
});

test('Issues tab sorts by severity by default and by title on request', () => {
  const bySeverity = renderAudit(`${base}/issues`).text;
  assert.ok(bySeverity.indexOf('Page returned HTTP 503') < bySeverity.indexOf('Little text content'));
  const byTitle = renderAudit(`${base}/issues?sort=title`).text;
  assert.ok(byTitle.indexOf('Heading levels are skipped') < byTitle.indexOf('Page returned HTTP 503'));
});

test('Pages tab lists the analysed page with its finding count and stored values', () => {
  const { text } = renderAudit(`${base}/pages`);
  assert.match(text, /https:\/\/fixture\.example\/ No title found 503 90 0 3 6/);
});

test('Analysis History lists every lifecycle state with durations and only offers results for successes', () => {
  const { text } = renderAudit(`${base}/history`);
  assert.match(text, /#dddddddd Homepage only failed FIRECRAWL_TIMEOUT/i, 'badge text is capitalised by CSS');
  assert.match(text, /48\.0 s/);
  assert.match(text, /#bbbbbbbb Latest Homepage only Completed/);
  assert.match(text, /6\.0 s/);
  assert.match(text, /No results/);
  // Table (xl and up) and cards (below xl) are both in the markup; CSS shows one. Each offers it once.
  assert.equal((text.match(/View results of #cccccccc/g) ?? []).length, 2, 'only the older success offers View results');
  assert.doesNotMatch(text, /View results of #(bbbbbbbb|dddddddd)/, 'not for the viewed run or the failed run');
});

test('selecting a previous run shows its own immutable results with a way back', () => {
  const { text } = renderAudit(`${base}?run=${OLDER_RUN}`);
  assert.match(text, /Viewing a historical analysis #cccccccc/);
  assert.match(text, /Return to latest/);
  assert.match(text, /No issues were detected by the implemented homepage checks/);
  const pages = renderAudit(`${base}/pages?run=${OLDER_RUN}`).text;
  assert.match(pages, /Fixture website — Studio 200 410 4 1 0/);
});

test('latest results stay visible while a new analysis runs', () => {
  const { text, html } = renderAudit(base, summaries.active);
  assert.match(text, /A new analysis is running\. The results below are from the previous successful analysis/);
  assert.match(html, /data-state="current"/);
  assert.match(text, /Total findings 6/);
});

test('latest results stay visible after a failed analysis, with the error and a retry', () => {
  const { text } = renderAudit(base, summaries.failed);
  assert.match(text, /The latest analysis failed/);
  assert.match(text, /Previous successful results are still shown below/);
  assert.match(text, /Retry analysis/);
  assert.match(text, /Total findings 6/);
});

test('a run ID that belongs to another project or tenant shows nothing', () => {
  const foreign = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
  const { text } = renderAudit(`${base}?run=${foreign}`, summaries.settled, (client) =>
    client.setQueryData(queryKeys.auditRun(PROJECT_ID, foreign), null));
  assert.match(text, /Analysis not available/);
  assert.doesNotMatch(text, /Total findings/);
});

test('a project with no analysis offers to start one and shows no metrics', () => {
  const { text } = renderAudit(base, summaries.empty);
  assert.match(text, /No analysis yet/);
  assert.match(text, /Start analysis/);
  assert.doesNotMatch(text, /Total findings/);
});

test('a viewer can read results but cannot start an analysis', () => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  client.setQueryData(queryKeys.analysisRuns(PROJECT_ID), summaries.settled);
  client.setQueryData(queryKeys.auditRun(PROJECT_ID, LATEST_RUN), runs.latest);
  client.setQueryData(queryKeys.runFindings(PROJECT_ID, LATEST_RUN), bounded(latestFindings));
  client.setQueryData(queryKeys.runPages(PROJECT_ID, LATEST_RUN), bounded(latestPages));
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <WorkspaceContext.Provider value={{ ...workspace, role: 'viewer' }}>
        <MemoryRouter initialEntries={[base]}>
          <Routes><Route path="/app/p/:projectId/audit" element={<WebsiteAudit />} /></Routes>
        </MemoryRouter>
      </WorkspaceContext.Provider>
    </QueryClientProvider>,
  );
  client.clear();
  assert.match(html, /Total findings/);
  assert.doesNotMatch(html, /Run again|Run analysis|Start analysis/);
});
