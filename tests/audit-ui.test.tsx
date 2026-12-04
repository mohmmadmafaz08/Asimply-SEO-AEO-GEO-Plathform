import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { AnalysisRun, AnalysisRunsSummary } from '../src/lib/api/analysisApi.ts';
import type { AuditFindingDetail, AuditOverview, AuditPageDetail } from '../src/lib/api/auditSchemas.ts';
import { OverviewTab } from '../src/features/audit/components/OverviewTab.tsx';
import { PageInspection } from '../src/features/audit/components/PageDetail.tsx';
import { FindingInspection } from '../src/features/audit/components/FindingDetail.tsx';
import { AuditHeader } from '../src/features/audit/components/AuditHeader.tsx';
import { Pager } from '../src/features/audit/components/primitives.tsx';
import { ZERO_FINDINGS_MESSAGE } from '../src/features/audit/components/states.tsx';
import { fixtureRpc } from './fixtures/audit-rpc.ts';
import { latestFindings, latestPages, LATEST_RUN, OLDER_RUN, PROJECT_ID } from './fixtures/audit-fixtures.ts';
import { plainText, renderResolved } from './helpers/audit-render.ts';

// Synthetic fixtures for rendering tests only. They never reach production data or UI.
const RUN: AnalysisRun = {
  id: 'c14ac915-efc6-4aab-9017-e95d3a9e37fd', scope: 'homepage', pageLimit: 1, status: 'succeeded', stage: 'completed',
  pagesDone: 1, findingsCount: 0, errorCode: null, errorMessage: null, createdAt: '2026-11-29T11:43:56.309Z',
  startedAt: '2026-11-29T11:43:58.217Z', finishedAt: '2026-11-29T11:44:05.334Z',
};

const render = (node: ReactNode) => renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);
const overviewOf = (runId: string) => fixtureRpc('audit_run_overview', { p_project_id: PROJECT_ID, p_run_id: runId }) as AuditOverview;

async function renderOverview(overview: AuditOverview) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const html = await renderResolved(client, () => renderToStaticMarkup(
    <QueryClientProvider client={client}><MemoryRouter>
      <OverviewTab projectId={PROJECT_ID} overview={overview} issuesHref={() => '/i'} pagesHref={() => '/p'} linksHref={() => '/l'} findingHref={(id) => `/f/${id}`} />
    </MemoryRouter></QueryClientProvider>,
  ));
  client.clear();
  return plainText(html);
}

test('zero findings shows the honest message and no quality claims', async () => {
  const text = await renderOverview(overviewOf(OLDER_RUN));
  assert.match(text, new RegExp(ZERO_FINDINGS_MESSAGE.replace('.', '\\.')));
  assert.match(text, /Pages analysed 1/);
  assert.match(text, /Website issues 0/);
  assert.doesNotMatch(text, /100%|perfect|fully optimi[sz]ed|guarantee/i);
  assert.doesNotMatch(text, /View all issues|Critical \d/, 'no empty list or chart');
});

test('overview metrics are the server counts; the preview is the most severe website findings', async () => {
  const text = await renderOverview(overviewOf(LATEST_RUN));
  assert.match(text, /Website issues 6/);
  assert.match(text, /Critical 1/);
  assert.match(text, /High 1/);
  assert.match(text, /Medium 2/);
  assert.match(text, /Low 2/);
  assert.doesNotMatch(text, /\d+(\.\d+)?%/, 'no invented percentages in text');
  assert.ok(text.indexOf('Page returned HTTP 503') < text.indexOf('Meta description is missing'), 'preview ordered by severity');
});

test('the overview separates website issues from limitations, page from site findings, stored from omitted, and says when a crawl was partial', async () => {
  const base = overviewOf(LATEST_RUN);
  const site: AuditOverview = {
    ...base,
    run: { ...base.run, scope: 'site', partial: true },
    counts: { ...base.counts, limitations: 2, page_findings: 5, site_findings: 1 },
    pages: { ...base.pages, failed: 1 },
    summary: {
      pages_fetched: 9, pages_failed: 1, pages_skipped: 4, page_findings: 5, site_findings_stored: 1, site_findings_omitted: 3,
      site_findings_detected: 4, limitations_total: 2, crawl_limitations: { skipped_by_reason: {} }, pages_failed_by_attribution: {},
      site_rule_coverage: {},
    },
  };
  const text = await renderOverview(site);
  assert.match(text, /Partial analysis: not every page of the website was crawled/);
  assert.match(text, /1 page could not be fetched/);
  assert.match(text, /Analysis limitations 2 \(listed apart from website issues\)/);
  assert.match(text, /Page findings 5 Site-wide findings 1/);
  assert.match(text, /Site-wide findings detected but not stored \(4 detected, at most 1,000 kept\) 3/);
  assert.match(text, /Canonical links/, 'site runs list every category');
});

test('the pager shows "of m" only for a final snapshot, and nothing for a single page', () => {
  const props = { label: 'Findings pages', pageNumber: 2, pageSize: 25, total: 60, hasMore: true, onPrevious: () => undefined, onNext: () => undefined };
  assert.match(plainText(render(<Pager {...props} snapshot="final" />)), /Page 2 of 3/);
  const live = plainText(render(<Pager {...props} snapshot="live" />));
  assert.match(live, /Page 2/);
  assert.doesNotMatch(live, /of 3/, 'no page count while the data can change');
  assert.equal(render(<Pager {...props} pageNumber={1} hasMore={false} snapshot="final" />), '');
});

const PAGE: AuditPageDetail = {
  ...latestPages[0], title: 'mafazstudios — App & Web Development Studio', word_count: 402, internal_link_count: 2, external_link_count: 1,
  headings: [{ level: 1, text: 'Home' }, { level: 3, text: 'Skipped' }, { level: 2, text: 'Section' }], findings: 1,
};

test('page inspection shows metadata with character counts, the heading outline and link counts', () => {
  const html = render(<PageInspection page={PAGE} flagged={new Set([1])} findings={<p>list</p>} siteFindings={null} />);
  const plain = plainText(html);
  assert.match(plain, /mafazstudios — App &amp; Web Development Studio 43 characters/);
  assert.match(plain, /Meta description Not found/);
  assert.ok(plain.indexOf('H1 Home') < plain.indexOf('H3 Skipped') && plain.indexOf('H3 Skipped') < plain.indexOf('H2 Section'));
  assert.match(html, /padding-left:32px/, 'H3 indented two levels');
  assert.match(plain, /Skipped level/);
  assert.match(plain, /Words in main content 402/);
  assert.match(plain, /Link targets are stored for link checks; their addresses are not shown here/);
  assert.match(plain, /Headings \(3\) · 1 H1/);
  assert.match(plain, /Pages linking here Not checked/, 'homepage pages have no inlink count');
  assert.match(plain, /not search engine index status/);
  assert.match(plain, /Findings on this page \(1\)/);
  assert.doesNotMatch(plain, /Site-wide findings listing this page/, 'no empty site-wide section');
});

test('page inspection never presents an unobserved value as measured', () => {
  const failed: AuditPageDetail = { ...PAGE, fetch_status: 'failed', fetch_error_code: 'PROVIDER_FAILED', title: null, http_status: null,
    signal_status: { rendered_head: 'unavailable', content: 'unavailable', links: 'unavailable', headings: 'unavailable' } };
  const plain = plainText(render(<PageInspection page={failed} flagged={new Set()} findings={null} siteFindings={null} />));
  assert.match(plain, /Not fetched \(PROVIDER_FAILED\)/);
  assert.match(plain, /Title Unavailable/, 'not "Not found": the head was never observed');
  assert.match(plain, /Words in main content Unavailable/);
  assert.match(plain, /Internal links on the page Unavailable/);
  assert.match(plain, /Headings \(3\) · 1 H1 Unavailable/);
  assert.match(plain, /Signal collection Page head \(rendered\) Unavailable/);
  const markdownOnly: AuditPageDetail = { ...PAGE, word_count_source: 'provider_markdown', signal_status: { rendered_head: 'collected', content: 'unavailable', links: 'collected', headings: 'collected' } };
  assert.match(plainText(render(<PageInspection page={markdownOnly} flagged={new Set()} findings={null} siteFindings={null} />)), /Words in main content Unavailable/);
});

test('finding inspection separates observed evidence from the recommendation', () => {
  const html = plainText(render(<FindingInspection finding={latestFindings[0]} pageHref="/p" />));
  assert.ok(html.indexOf('Observed') < html.indexOf('Why it matters'));
  assert.ok(html.indexOf('Why it matters') < html.indexOf('Recommended action'));
  assert.match(html, /HTTP status 503/);
  assert.match(html, /availability\.http_error · version 1/);
  assert.match(html, /Website issue/);
  assert.match(html, /Not AI-generated/);
});

test('a site-wide finding names its scope and shows nested evidence as text', () => {
  const site: AuditFindingDetail = { ...latestFindings[1], page: null, scope: 'site', affected_pages: 3, attribution: 'website',
    evidence: { pairs: [{ a: 'https://fixture.example/a', b: 'https://fixture.example/b' }], pairs_total: 1 } };
  const plain = plainText(render(<FindingInspection finding={site} pageHref={null} affected={<p>affected list</p>} />));
  assert.match(plain, /Scope Site-wide: 3 pages/);
  assert.match(plain, /Affected pages \(3\) affected list/);
  assert.match(plain, /pairs \[\{&quot;a&quot;:&quot;https:\/\/fixture\.example\/a&quot;/);
});

test('untrusted page content is rendered as text, never as HTML', () => {
  const hostile = { ...PAGE, title: '<img src=x onerror=alert(1)>', headings: [{ level: 1, text: '<script>alert(1)</script>' }] };
  const html = render(<PageInspection page={hostile} flagged={new Set()} findings={null} siteFindings={null} />);
  assert.doesNotMatch(html, /<img|<script/);
  assert.match(html, /&lt;script&gt;/);
  const javascriptUrl = render(<FindingInspection finding={{ ...latestFindings[0], page: { ...latestFindings[0].page!, url: 'javascript:alert(1)' } }} pageHref={null} />);
  assert.doesNotMatch(javascriptUrl, /href="javascript:/);
});

function summary(overrides: Partial<AnalysisRunsSummary>): AnalysisRunsSummary {
  return { active: null, latestSucceeded: RUN, latestFailed: null, ...overrides };
}
const header = (s: AnalysisRunsSummary, extra: Partial<Parameters<typeof AuditHeader>[0]> = {}) => render(
  <AuditHeader domain="mafazstudios.netlify.app" summary={s} viewedRun={RUN} isHistorical={false} latestHref="/latest" historyHref="/history"
    canStart starting={false} startError={null} onStart={() => undefined} {...extra} />,
);

test('the header states the scope and the latest analysis time', () => {
  const plain = plainText(header(summary({})));
  assert.match(plain, /Homepage only \(other pages are not crawled yet\)/);
  assert.match(plain, /Up to date with the latest successful analysis/);
  assert.match(plain, /Run again/);
  const site = plainText(header(summary({}), { viewedRun: { ...RUN, scope: 'site' } }));
  assert.match(site, /Scope Website/);
  assert.doesNotMatch(site, /other pages are not crawled yet/);
});

test('while a new run is active, previous results stay and a duplicate start is disabled', () => {
  const active = { ...RUN, id: 'active', status: 'running' as const, stage: 'analysing' as const, finishedAt: null };
  const html = header(summary({ active }));
  assert.match(plainText(html), /A new analysis is running\. The results below are from the previous successful analysis/);
  assert.match(html, /<button[^>]*disabled=""[^>]*>[\s\S]*?Run again/);
  assert.match(html, /data-state="current"/);
});

test('a failed run shows its error and a retry, and says previous results are kept', () => {
  const failed = { ...RUN, id: 'failed', status: 'failed' as const, stage: 'failed' as const, errorCode: 'FIRECRAWL_TIMEOUT', errorMessage: 'The Firecrawl scrape request timed out.' };
  const plain = plainText(header(summary({ latestFailed: failed })));
  assert.match(plain, /The latest analysis failed/);
  assert.match(plain, /FIRECRAWL_TIMEOUT/);
  assert.match(plain, /Previous successful results are still shown below/);
  assert.match(plain, /Retry analysis/);
});

test('a historical run is labelled and offers a way back to the latest', () => {
  const plain = plainText(header(summary({}), { isHistorical: true, viewedRun: { ...RUN, id: '6304084a-cd87-4aa4-8df4-05e5cb33fbe2' } }));
  assert.match(plain, /Viewing a historical analysis #6304084a/);
  assert.match(plain, /Return to latest/);
});

test('viewers see results but no analysis action', () => {
  assert.doesNotMatch(header(summary({}), { canStart: false }), /Run again|Retry analysis/);
});
