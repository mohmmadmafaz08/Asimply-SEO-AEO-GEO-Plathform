import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { AnalysisRun } from '../src/lib/api/analysisApi.ts';
import type { AuditFinding, AuditPage } from '../src/lib/api/auditApi.ts';
import {
  applyFindingFilters, applyPageFilters, categoryCounts, characterCount, EMPTY_FILTERS, EMPTY_PAGE_FILTERS,
  findingsPerPage, flaggedHeadingIndexes, formatDuration, hasActiveFilters, headingOutline, paginate,
  prioritizedFindings, runDurationMs, runReference, selectRun, severityCounts,
} from '../src/features/audit/model.ts';
import { applyAuditChange, auditPath, auditSearchParams, parseAuditSearch } from '../src/features/audit/auditParams.ts';
import type { FindingFilters } from '../src/features/audit/model.ts';
import { RULE_CATALOG } from '../src/features/audit/ruleCatalog.ts';
import { buildBreadcrumbs } from '../src/features/workspace/breadcrumb-trail.ts';

// Synthetic test fixtures only.
const PAGE_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_PAGE = '22222222-2222-4222-8222-222222222222';
const RUN_ID = '33333333-3333-4333-8333-333333333333';

function finding(overrides: Partial<AuditFinding>): AuditFinding {
  return {
    id: `f-${overrides.ruleId ?? 'x'}-${overrides.pageId ?? PAGE_ID}`,
    runId: RUN_ID, pageId: PAGE_ID, pageUrl: 'https://example.test/', ruleId: 'metadata.title.long', ruleVersion: 1,
    category: 'metadata', severity: 'low', title: 'Page title is long', description: 'd', recommendation: 'r',
    evidence: {}, detectedAt: '2026-11-29T10:00:00Z', ...overrides,
  };
}

const FINDINGS = [
  finding({ id: 'a', ruleId: 'links.internal.none', category: 'links', severity: 'medium', title: 'No internal links found' }),
  finding({ id: 'b', ruleId: 'availability.http_error', category: 'availability', severity: 'critical', title: 'Page returned HTTP 404', pageId: OTHER_PAGE, pageUrl: 'https://example.test/missing' }),
  finding({ id: 'c', ruleId: 'metadata.title.missing', category: 'metadata', severity: 'high', title: 'Page title is missing' }),
  finding({ id: 'd', ruleId: 'content.thin', category: 'content', severity: 'low', title: 'Little text content' }),
  finding({ id: 'e', ruleId: 'headings.h1.multiple', category: 'headings', severity: 'low', title: 'More than one H1 heading' }),
];

function run(overrides: Partial<AnalysisRun>): AnalysisRun {
  return {
    id: RUN_ID, scope: 'homepage', pageLimit: 1, status: 'succeeded', stage: 'completed', pagesDone: 1, findingsCount: 0,
    errorCode: null, errorMessage: null, createdAt: '2026-11-29T11:43:56.309Z', startedAt: '2026-11-29T11:43:58.217Z',
    finishedAt: '2026-11-29T11:44:05.334Z', ...overrides,
  };
}

test('severity aggregation counts every finding exactly once', () => {
  assert.deepEqual(severityCounts(FINDINGS), { critical: 1, high: 1, medium: 1, low: 2, total: 5 });
  assert.deepEqual(severityCounts([]), { critical: 0, high: 0, medium: 0, low: 0, total: 0 });
});

test('category aggregation lists only categories that have findings, in display order', () => {
  assert.deepEqual(categoryCounts(FINDINGS).map((entry) => [entry.category, entry.count]), [
    ['availability', 1], ['metadata', 1], ['headings', 1], ['links', 1], ['content', 1],
  ]);
  assert.deepEqual(categoryCounts([]), []);
});

test('search matches issue title or affected URL, case-insensitively', () => {
  const byTitle = applyFindingFilters(FINDINGS, { ...EMPTY_FILTERS, query: 'TITLE' });
  assert.deepEqual(byTitle.map((item) => item.id), ['c']);
  const byUrl = applyFindingFilters(FINDINGS, { ...EMPTY_FILTERS, query: '/missing' });
  assert.deepEqual(byUrl.map((item) => item.id), ['b']);
});

test('severity and category filters combine with search and sorting', () => {
  const low = applyFindingFilters(FINDINGS, { ...EMPTY_FILTERS, severities: ['low'] });
  assert.deepEqual(low.map((item) => item.id), ['d', 'e']);
  const combined = applyFindingFilters(FINDINGS, { query: 'h1', severities: ['low'], categories: ['headings'], sort: 'title' });
  assert.deepEqual(combined.map((item) => item.id), ['e']);
  assert.deepEqual(applyFindingFilters(FINDINGS, { ...EMPTY_FILTERS, categories: ['links'], severities: ['critical'] }), []);
});

test('sorting by severity is most severe first, then by title; sorting by title is alphabetical', () => {
  assert.deepEqual(applyFindingFilters(FINDINGS, EMPTY_FILTERS).map((item) => item.id), ['b', 'c', 'a', 'd', 'e']);
  assert.deepEqual(applyFindingFilters(FINDINGS, { ...EMPTY_FILTERS, sort: 'title' }).map((item) => item.title), [
    'Little text content', 'More than one H1 heading', 'No internal links found', 'Page returned HTTP 404', 'Page title is missing',
  ]);
  assert.deepEqual(prioritizedFindings(FINDINGS, 2).map((item) => item.id), ['b', 'c']);
});

test('filters report whether any are active', () => {
  assert.equal(hasActiveFilters(EMPTY_FILTERS), false);
  assert.equal(hasActiveFilters({ ...EMPTY_FILTERS, query: '  ' }), false);
  assert.equal(hasActiveFilters({ ...EMPTY_FILTERS, severities: ['high'] }), true);
});

test('pagination is bounded and clamps out-of-range pages', () => {
  const items = Array.from({ length: 53 }, (_, index) => index);
  assert.deepEqual(paginate(items, 3, 25), { items: [50, 51, 52], page: 3, pageCount: 3, total: 53 });
  assert.equal(paginate(items, 99, 25).page, 3);
  assert.equal(paginate(items, -1, 25).page, 1);
  assert.deepEqual(paginate([], 1, 25), { items: [], page: 1, pageCount: 1, total: 0 });
});

test('character counts use the same measure as the audit rules and keep absence distinct from empty', () => {
  assert.equal(characterCount('mafazstudios — App & Web Development Studio'), 43);
  assert.equal(characterCount(''), 0);
  assert.equal(characterCount(null), null);
});

test('the heading outline keeps document order and shows skipped levels as depth', () => {
  const headings = [{ level: 1, text: 'Home' }, { level: 3, text: 'Skipped' }, { level: 2, text: 'Section' }];
  assert.deepEqual(headingOutline(headings).map((node) => [node.text, node.depth]), [['Home', 0], ['Skipped', 2], ['Section', 1]]);
  const skipped = finding({ ruleId: 'headings.level_skipped', category: 'headings', evidence: { from_level: 1, to_level: 3, heading: 'Skipped' } });
  assert.deepEqual([...flaggedHeadingIndexes(headings, [skipped])], [1]);
  assert.equal(flaggedHeadingIndexes(headings, [finding({})]).size, 0);
});

test('findings are counted per page without extra requests', () => {
  assert.deepEqual([...findingsPerPage(FINDINGS)], [[PAGE_ID, 4], [OTHER_PAGE, 1]]);
});

test('page filters search URL and title and sort deterministically', () => {
  const pages: AuditPage[] = [
    { id: PAGE_ID, runId: RUN_ID, url: 'https://example.test/', finalUrl: null, httpStatus: 200, title: 'Home', metaDescription: null, headings: [], internalLinkCount: 2, externalLinkCount: 1, wordCount: 400, fetchedAt: '2026-11-29T10:00:00Z' },
    { id: OTHER_PAGE, runId: RUN_ID, url: 'https://example.test/missing', finalUrl: null, httpStatus: 404, title: null, metaDescription: null, headings: [], internalLinkCount: 0, externalLinkCount: 0, wordCount: 10, fetchedAt: '2026-11-29T10:00:00Z' },
  ];
  const counts = new Map([[OTHER_PAGE, 3]]);
  assert.deepEqual(applyPageFilters(pages, counts, EMPTY_PAGE_FILTERS).map((page) => page.id), [PAGE_ID, OTHER_PAGE]);
  assert.deepEqual(applyPageFilters(pages, counts, { ...EMPTY_PAGE_FILTERS, sort: 'findings' }).map((page) => page.id), [OTHER_PAGE, PAGE_ID]);
  assert.deepEqual(applyPageFilters(pages, counts, { ...EMPTY_PAGE_FILTERS, onlyWithFindings: true }).map((page) => page.id), [OTHER_PAGE]);
  assert.deepEqual(applyPageFilters(pages, counts, { ...EMPTY_PAGE_FILTERS, query: 'home' }).map((page) => page.id), [PAGE_ID]);
});

test('execution duration comes from persisted start and finish times', () => {
  assert.equal(runDurationMs(run({})), 7117);
  assert.equal(formatDuration(runDurationMs(run({}))), '7.1 s');
  assert.equal(runDurationMs(run({ startedAt: null })), null);
  assert.equal(runDurationMs(run({ finishedAt: null })), null);
  assert.equal(formatDuration(null), '—');
  assert.equal(formatDuration(125_000), '2 min 5 s');
  assert.equal(runReference('c14ac915-efc6-4aab-9017-e95d3a9e37fd'), '#c14ac915');
});

test('run selection defaults to the latest success and marks other runs as historical', () => {
  const latest = run({ id: 'latest' });
  assert.deepEqual(selectRun(latest, null), { runId: 'latest', isHistorical: false });
  assert.deepEqual(selectRun(latest, 'older'), { runId: 'older', isHistorical: true });
  assert.deepEqual(selectRun(latest, 'latest'), { runId: 'latest', isHistorical: false });
  assert.deepEqual(selectRun(null, null), { runId: null, isHistorical: false });
});

test('audit URL state round-trips and rejects malformed values', () => {
  const state = {
    runId: RUN_ID, findingId: null, pageId: PAGE_ID, pageNumber: 2,
    filters: { query: 'title', severities: ['high' as const, 'low' as const], categories: ['metadata' as const], sort: 'title' as const },
  };
  assert.deepEqual(parseAuditSearch(auditSearchParams(state)), state);
  const junk = parseAuditSearch(new URLSearchParams('run=1;drop&severity=urgent,high&category=evil&sort=x&p=-3&finding=../x'));
  assert.deepEqual(junk, {
    runId: null, findingId: null, pageId: null, pageNumber: 1,
    filters: { query: '', severities: ['high'], categories: [], sort: 'severity' },
  });
  assert.equal(auditPath('p1'), '/app/p/p1/audit');
  assert.equal(auditPath('p1', 'issues', { runId: RUN_ID }), `/app/p/p1/audit/issues?run=${RUN_ID}`);
});

test('a typed search keeps its spaces in the URL so multi-word searches can be typed', () => {
  const typed = { ...EMPTY_FILTERS, query: 'missing ' };
  assert.equal(parseAuditSearch(auditSearchParams({ filters: typed })).filters.query, 'missing ');
  assert.equal(auditSearchParams({ filters: { ...EMPTY_FILTERS, query: '   ' } }).has('q'), false);
});

test('filter changes apply to the latest URL, so fast successive changes do not undo each other', () => {
  // The URL already has the search cleared; the click handler was rendered while q=missing.
  const latest = new URLSearchParams('severity=high');
  const clickMedium = (filters: FindingFilters): FindingFilters => ({ ...filters, severities: [...filters.severities, 'medium'] });
  const next = parseAuditSearch(applyAuditChange(latest, (state) => ({ filters: clickMedium(state.filters), pageNumber: 1 })));
  assert.deepEqual(next.filters, { ...EMPTY_FILTERS, severities: ['high', 'medium'] });
  assert.deepEqual(parseAuditSearch(applyAuditChange(new URLSearchParams(`run=${RUN_ID}&p=3`), { pageNumber: 1 })),
    { ...parseAuditSearch(new URLSearchParams(`run=${RUN_ID}`)) });
});

test('breadcrumbs include the audit tab', () => {
  const context = { organizationName: 'Org', project: { id: 'p1', name: 'Site' } };
  assert.deepEqual(buildBreadcrumbs('/app/p/p1/audit/pages', context).map((crumb) => crumb.label), ['Org', 'Site', 'Website Audit', 'Pages']);
  assert.deepEqual(buildBreadcrumbs('/app/p/p1/audit', context).map((crumb) => crumb.label), ['Org', 'Site', 'Website Audit']);
});

test('every implemented audit rule has catalog text, and the catalog has no unknown rules', () => {
  const source = readFileSync(new URL('../supabase/functions/_shared/analysis/rules.ts', import.meta.url), 'utf8');
  const ruleIds = [...source.matchAll(/finding\('([a-z0-9_.-]+)'/g)].map((match) => match[1]).sort();
  assert.ok(ruleIds.length >= 12);
  assert.deepEqual(Object.keys(RULE_CATALOG).sort(), ruleIds);
  for (const entry of Object.values(RULE_CATALOG)) {
    assert.doesNotMatch(entry.whyItMatters, /rank(ing)?s? (higher|better|improve)|traffic|revenue|guarantee/i);
  }
});
