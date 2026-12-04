import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { AnalysisRun } from '../src/lib/api/analysisApi.ts';
import {
  characterCount, EMPTY_FILTERS, findingQuery, flaggedHeadingIndexes, formatDuration, hasActiveFilters, headingOutline, pageCount,
  runDurationMs, runReference, selectRun, severityCountsFrom,
} from '../src/features/audit/model.ts';
import { applyAuditChange, auditPath, auditSearchParams, parseAuditSearch } from '../src/features/audit/auditParams.ts';
import { EMPTY_PAGE_FILTERS } from '../src/features/audit/pageModel.ts';
import { EMPTY_LINK_FILTERS } from '../src/features/audit/linkOutcomes.ts';
import type { FindingFilters } from '../src/features/audit/model.ts';
import { currentStack, type CursorStack, stepCursor } from '../src/features/audit/cursorPages.ts';
import { RULE_CATALOG } from '../src/features/audit/ruleCatalog.ts';
import { buildBreadcrumbs } from '../src/features/workspace/breadcrumb-trail.ts';

// Synthetic test fixtures only.
const PAGE_ID = '11111111-1111-4111-8111-111111111111';
const RUN_ID = '33333333-3333-4333-8333-333333333333';

function run(overrides: Partial<AnalysisRun>): AnalysisRun {
  return {
    id: RUN_ID, scope: 'homepage', pageLimit: 1, status: 'succeeded', stage: 'completed', pagesDone: 1, findingsCount: 0,
    errorCode: null, errorMessage: null, createdAt: '2026-11-29T11:43:56.309Z', startedAt: '2026-11-29T11:43:58.217Z',
    finishedAt: '2026-11-29T11:44:05.334Z', ...overrides,
  };
}

test('severity counts come from the server count map; missing severities are zero', () => {
  assert.deepEqual(severityCountsFrom({ critical: 1, low: 2 }), { critical: 1, high: 0, medium: 0, low: 2, total: 3 });
  assert.deepEqual(severityCountsFrom({}), { critical: 0, high: 0, medium: 0, low: 0, total: 0 });
});

test('UI filters become one canonical server query (sorted lists, source as attribution)', () => {
  assert.deepEqual(findingQuery({ ...EMPTY_FILTERS, query: '  missing ', severities: ['low', 'high'], categories: ['links', 'content'] }), {
    q: 'missing', severity: ['high', 'low'], category: ['content', 'links'], attribution: undefined, origin: undefined, rule: [], evidence: [],
  });
  assert.deepEqual(findingQuery({ ...EMPTY_FILTERS, source: 'website' }).attribution, ['website']);
  assert.deepEqual(findingQuery({ ...EMPTY_FILTERS, source: 'limitations' }).attribution, ['provider', 'crawler_policy', 'unknown']);
  assert.deepEqual(findingQuery({ ...EMPTY_FILTERS, severities: ['high', 'low'] }), findingQuery({ ...EMPTY_FILTERS, severities: ['low', 'high'] }),
    'equal filters in another order share one query (and cache entry)');
});

test('filters report whether any are active', () => {
  assert.equal(hasActiveFilters(EMPTY_FILTERS), false);
  assert.equal(hasActiveFilters({ ...EMPTY_FILTERS, query: '  ' }), false);
  assert.equal(hasActiveFilters({ ...EMPTY_FILTERS, severities: ['high'] }), true);
  assert.equal(hasActiveFilters({ ...EMPTY_FILTERS, source: 'limitations' }), true);
});

test('page counts come from the exact total, and are withheld while the data can change', () => {
  assert.equal(pageCount(53, 25, 'final'), 3);
  assert.equal(pageCount(0, 25, 'final'), 1);
  assert.equal(pageCount(53, 25, 'live'), null);
});

test('the cursor stack moves forward and back exactly, and restarts when its inputs change', () => {
  let state: CursorStack = { key: 'a', stack: [null] };
  state = stepCursor(state, 'a', { type: 'next', cursor: 'c1' });
  state = stepCursor(state, 'a', { type: 'next', cursor: 'c2' });
  assert.deepEqual(currentStack(state, 'a'), [null, 'c1', 'c2']);
  state = stepCursor(state, 'a', { type: 'previous' });
  assert.deepEqual(currentStack(state, 'a'), [null, 'c1']);
  assert.deepEqual(currentStack(state, 'b'), [null], 'other filters: page 1, the old cursor is never reused');
  assert.deepEqual(stepCursor(state, 'b', { type: 'next', cursor: 'x' }).stack, [null, 'x']);
  assert.deepEqual(stepCursor({ key: 'a', stack: [null] }, 'a', { type: 'previous' }).stack, [null], 'never before page 1');
  assert.deepEqual(stepCursor(state, 'a', { type: 'reset' }).stack, [null]);
});

test('character counts use the same measure as the audit rules and keep absence distinct from empty', () => {
  assert.equal(characterCount('mafazstudios — App & Web Development Studio'), 43);
  assert.equal(characterCount(''), 0);
  assert.equal(characterCount(null), null);
});

test('the heading outline keeps document order and shows skipped levels as depth', () => {
  const headings = [{ level: 1, text: 'Home' }, { level: 3, text: 'Skipped' }, { level: 2, text: 'Section' }];
  assert.deepEqual(headingOutline(headings).map((node) => [node.text, node.depth]), [['Home', 0], ['Skipped', 2], ['Section', 1]]);
  assert.deepEqual([...flaggedHeadingIndexes(headings, [{ from_level: 1, to_level: 3, heading: 'Skipped' }])], [1]);
  assert.equal(flaggedHeadingIndexes(headings, [{}, null, 'text']).size, 0);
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

test('audit URL state round-trips and rejects malformed values; list positions are not in the URL', () => {
  const state = {
    runId: RUN_ID, findingId: null, pageId: PAGE_ID,
    filters: {
      query: 'title', severities: ['high' as const, 'low' as const], categories: ['metadata' as const, 'canonical' as const], source: 'website' as const,
      origin: 'site_rule' as const, rules: ['links.internal.broken', 'metadata.title.missing'], evidence: ['confirmed' as const, 'advisory' as const], sort: 'title' as const,
    },
    pages: { query: 'blog', statuses: ['4xx' as const, 'failed' as const], indexability: ['non_indexable' as const], sitemap: 'out' as const, withFindings: true, sort: 'words' as const },
    targetId: 42, links: { query: 'old', groups: ['confirmed_broken' as const], sort: 'outcome' as const },
  };
  assert.deepEqual(parseAuditSearch(auditSearchParams(state)), state);
  const junk = parseAuditSearch(new URLSearchParams('run=1;drop&severity=urgent,high&category=evil&sort=x&p=3&source=all&finding=../x&origin=page&rule=Bad%20Rule,links.internal.broken&evidence=certain,observed'));
  assert.deepEqual(junk, {
    runId: null, findingId: null, pageId: null,
    filters: { ...EMPTY_FILTERS, severities: ['high'], rules: ['links.internal.broken'], evidence: ['observed'] },
    pages: EMPTY_PAGE_FILTERS, targetId: null, links: EMPTY_LINK_FILTERS,
  });
  assert.deepEqual(parseAuditSearch(new URLSearchParams('pstatus=9xx,2xx&pindex=maybe&psitemap=yes&pfindings=true&psort=random')).pages,
    { ...EMPTY_PAGE_FILTERS, statuses: ['2xx'] }, 'malformed pages filters fall back to defaults');
  const many = Array.from({ length: 60 }, (_, index) => `rule.n${index}`).join(',');
  assert.equal(parseAuditSearch(new URLSearchParams(`rule=${many}`)).filters.rules.length, 50, 'capped at the server list limit');
  assert.equal(auditSearchParams(junk).has('p'), false, 'a page number from an old URL is dropped (cursors cannot be bookmarked)');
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
  const next = parseAuditSearch(applyAuditChange(latest, (state) => ({ filters: clickMedium(state.filters) })));
  assert.deepEqual(next.filters, { ...EMPTY_FILTERS, severities: ['high', 'medium'] });
});

test('breadcrumbs include the audit tab', () => {
  const context = { organizationName: 'Org', project: { id: 'p1', name: 'Site' } };
  assert.deepEqual(buildBreadcrumbs('/app/p/p1/audit/pages', context).map((crumb) => crumb.label), ['Org', 'Site', 'Website Audit', 'Pages']);
  assert.deepEqual(buildBreadcrumbs('/app/p/p1/audit', context).map((crumb) => crumb.label), ['Org', 'Site', 'Website Audit']);
});

test('every homepage rule has catalog text, and no catalog text promises outcomes', () => {
  const source = readFileSync(new URL('../supabase/functions/_shared/analysis/rules.ts', import.meta.url), 'utf8');
  const ruleIds = [...source.matchAll(/finding\('([a-z0-9_.-]+)'/g)].map((match) => match[1]).sort();
  assert.ok(ruleIds.length >= 12);
  for (const id of ruleIds) assert.ok(Object.hasOwn(RULE_CATALOG, id), id);
  for (const entry of Object.values(RULE_CATALOG)) {
    assert.doesNotMatch(entry.whyItMatters, /rank(ing)?s? (higher|better|improve)|traffic|revenue|guarantee|featured snippet|cited by/i);
  }
});
