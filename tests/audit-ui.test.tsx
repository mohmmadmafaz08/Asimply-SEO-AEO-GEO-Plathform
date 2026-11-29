import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import type { AnalysisRun, AnalysisRunsSummary } from '../src/lib/api/analysisApi.ts';
import type { AuditFinding, AuditPage, BoundedList } from '../src/lib/api/auditApi.ts';
import { OverviewTab } from '../src/features/audit/components/OverviewTab.tsx';
import { IssuesTab } from '../src/features/audit/components/IssuesTab.tsx';
import { PageInspection } from '../src/features/audit/components/PageDetail.tsx';
import { FindingInspection } from '../src/features/audit/components/FindingDetail.tsx';
import { AuditHeader } from '../src/features/audit/components/AuditHeader.tsx';
import { ZERO_FINDINGS_MESSAGE } from '../src/features/audit/components/states.tsx';
import { EMPTY_FILTERS } from '../src/features/audit/model.ts';

// Synthetic fixtures for rendering tests only. They never reach production data or UI.
const RUN: AnalysisRun = {
  id: 'c14ac915-efc6-4aab-9017-e95d3a9e37fd', scope: 'homepage', pageLimit: 1, status: 'succeeded', stage: 'completed',
  pagesDone: 1, findingsCount: 0, errorCode: null, errorMessage: null, createdAt: '2026-11-29T11:43:56.309Z',
  startedAt: '2026-11-29T11:43:58.217Z', finishedAt: '2026-11-29T11:44:05.334Z',
};
const PAGE_ID = '11111111-1111-4111-8111-111111111111';

function finding(overrides: Partial<AuditFinding>): AuditFinding {
  return {
    id: `f-${overrides.ruleId}`, runId: RUN.id, pageId: PAGE_ID, pageUrl: 'https://example.test/', ruleId: 'content.thin',
    ruleVersion: 1, category: 'content', severity: 'low', title: 'Little text content', description: 'The main content has about 90 words.',
    recommendation: 'Explain what you offer in plain text.', evidence: { word_count: 90 }, detectedAt: '2026-11-29T11:44:04Z',
    ...overrides,
  };
}

const SYNTHETIC = [
  finding({ ruleId: 'availability.http_error', category: 'availability', severity: 'critical', title: 'Page returned HTTP 500', evidence: { http_status: 500 } }),
  finding({ ruleId: 'metadata.description.missing', category: 'metadata', severity: 'medium', title: 'Meta description is missing', evidence: {} }),
  finding({ ruleId: 'content.thin' }),
];

const list = <T,>(items: T[], total = items.length): BoundedList<T> => ({ items, total, truncated: total > items.length });
const render = (node: ReactNode) => renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('zero findings shows the honest message and no quality claims', () => {
  const html = render(<OverviewTab run={RUN} findings={list([])} issuesHref="/i" findingHref={() => '/f'} />);
  assert.match(html, new RegExp(ZERO_FINDINGS_MESSAGE.replace('.', '\\.')));
  assert.match(text(html), /Pages analysed 1/);
  assert.match(text(html), /Total findings 0/);
  assert.doesNotMatch(html, /100%|perfect|fully optimi[sz]ed|guarantee/i);
  assert.doesNotMatch(html, /Highest-priority findings/, 'no empty preview or chart');
});

test('overview metrics and severity counts match the findings dataset', () => {
  const html = text(render(<OverviewTab run={{ ...RUN, findingsCount: 3 }} findings={list(SYNTHETIC)} issuesHref="/i" findingHref={(id) => `/f/${id}`} />));
  assert.match(html, /Total findings 3/);
  assert.match(html, /Critical 1/);
  assert.match(html, /High 0/);
  assert.match(html, /Medium 1/);
  assert.match(html, /Low 1/);
  assert.doesNotMatch(html, /\d+(\.\d+)?%/, 'no invented percentages in text');
  assert.ok(html.indexOf('Page returned HTTP 500') < html.indexOf('Meta description is missing'), 'preview ordered by severity');
});

test('the issues explorer filters by search and shows a reset state when nothing matches', () => {
  const props = { findings: list(SYNTHETIC), pageNumber: 1, onFiltersChange: () => undefined, onPageChange: () => undefined, findingHref: (id: string) => `/f/${id}` };
  const all = text(render(<IssuesTab {...props} filters={EMPTY_FILTERS} />));
  assert.match(all, /3 of 3 findings/);
  const searched = text(render(<IssuesTab {...props} filters={{ ...EMPTY_FILTERS, query: 'meta' }} />));
  assert.match(searched, /1 of 3 findings/);
  assert.doesNotMatch(searched, /Page returned HTTP 500/);
  const none = text(render(<IssuesTab {...props} filters={{ ...EMPTY_FILTERS, severities: ['high'] }} />));
  assert.match(none, /No findings match the selected filters/);
  assert.match(none, /Reset filters/);
});

test('the issues explorer shows the zero-findings message instead of an empty table', () => {
  const html = render(<IssuesTab findings={list([])} filters={EMPTY_FILTERS} pageNumber={1}
    onFiltersChange={() => undefined} onPageChange={() => undefined} findingHref={() => '/f'} />);
  assert.match(html, /No issues were detected by the implemented homepage checks/);
  assert.doesNotMatch(html, /<table/);
});

const PAGE: AuditPage = {
  id: PAGE_ID, runId: RUN.id, url: 'https://example.test/', finalUrl: 'https://example.test/', httpStatus: 200,
  title: 'mafazstudios — App & Web Development Studio', metaDescription: null,
  headings: [{ level: 1, text: 'Home' }, { level: 3, text: 'Skipped' }, { level: 2, text: 'Section' }],
  internalLinkCount: 2, externalLinkCount: 1, wordCount: 402, fetchedAt: '2026-11-29T11:44:02Z',
};

test('page inspection shows metadata with character counts, the heading outline and link counts', () => {
  const skipped = finding({ ruleId: 'headings.level_skipped', category: 'headings', title: 'Heading levels are skipped', evidence: { from_level: 1, to_level: 3, heading: 'Skipped' } });
  const html = render(<PageInspection page={PAGE} findings={[skipped]} findingHref={() => '/f'} />);
  const plain = text(html);
  assert.match(plain, /mafazstudios — App &amp; Web Development Studio 43 characters/);
  assert.match(plain, /Meta description Not found/);
  assert.ok(plain.indexOf('H1 Home') < plain.indexOf('H3 Skipped') && plain.indexOf('H3 Skipped') < plain.indexOf('H2 Section'));
  assert.match(html, /padding-left:32px/, 'H3 indented two levels');
  assert.match(plain, /Skipped level/);
  assert.match(plain, /Words in main content 402/);
  assert.match(plain, /Only link counts are stored/);
  assert.match(plain, /Findings on this page \(1\)/);
});

test('finding inspection separates observed evidence from the recommendation', () => {
  const html = text(render(<FindingInspection finding={SYNTHETIC[0]} pageHref="/p" />));
  assert.ok(html.indexOf('Observed') < html.indexOf('Why it matters'));
  assert.ok(html.indexOf('Why it matters') < html.indexOf('Recommended action'));
  assert.match(html, /HTTP status 500/);
  assert.match(html, /availability\.http_error · version 1/);
  assert.match(html, /Not AI-generated/);
});

test('untrusted page content is rendered as text, never as HTML', () => {
  const hostile = { ...PAGE, title: '<img src=x onerror=alert(1)>', headings: [{ level: 1, text: '<script>alert(1)</script>' }] };
  const html = render(<PageInspection page={hostile} findings={[]} findingHref={() => '/f'} />);
  assert.doesNotMatch(html, /<img|<script/);
  assert.match(html, /&lt;script&gt;/);
  const javascriptUrl = render(<FindingInspection finding={finding({ pageUrl: 'javascript:alert(1)' })} pageHref={null} />);
  assert.doesNotMatch(javascriptUrl, /href="javascript:/);
});

function summary(overrides: Partial<AnalysisRunsSummary>): AnalysisRunsSummary {
  return { active: null, latestSucceeded: RUN, latestFailed: null, ...overrides };
}
const header = (s: AnalysisRunsSummary, extra: Partial<Parameters<typeof AuditHeader>[0]> = {}) => render(
  <AuditHeader domain="mafazstudios.netlify.app" summary={s} viewedRun={RUN} isHistorical={false} latestHref="/latest"
    canStart starting={false} startError={null} onStart={() => undefined} {...extra} />,
);

test('the header states the homepage-only scope and the latest analysis time', () => {
  const plain = text(header(summary({})));
  assert.match(plain, /Homepage only \(other pages are not crawled yet\)/);
  assert.match(plain, /Up to date with the latest successful analysis/);
  assert.match(plain, /Run again/);
});

test('while a new run is active, previous results stay and a duplicate start is disabled', () => {
  const active = { ...RUN, id: 'active', status: 'running' as const, stage: 'analysing' as const, finishedAt: null };
  const html = header(summary({ active }));
  assert.match(text(html), /A new analysis is running\. The results below are from the previous successful analysis/);
  assert.match(html, /<button[^>]*disabled=""[^>]*>[\s\S]*?Run again/);
  assert.match(html, /data-state="current"/);
});

test('a failed run shows its error and a retry, and says previous results are kept', () => {
  const failed = { ...RUN, id: 'failed', status: 'failed' as const, stage: 'failed' as const, errorCode: 'FIRECRAWL_TIMEOUT', errorMessage: 'The Firecrawl scrape request timed out.' };
  const plain = text(header(summary({ latestFailed: failed })));
  assert.match(plain, /The latest analysis failed/);
  assert.match(plain, /FIRECRAWL_TIMEOUT/);
  assert.match(plain, /Previous successful results are still shown below/);
  assert.match(plain, /Retry analysis/);
});

test('a historical run is labelled and offers a way back to the latest', () => {
  const plain = text(header(summary({}), { isHistorical: true, viewedRun: { ...RUN, id: '6304084a-cd87-4aa4-8df4-05e5cb33fbe2' } }));
  assert.match(plain, /Viewing a historical analysis #6304084a/);
  assert.match(plain, /Return to latest/);
});

test('viewers see results but no analysis action', () => {
  assert.doesNotMatch(header(summary({}), { canStart: false }), /Run again|Retry analysis/);
});
