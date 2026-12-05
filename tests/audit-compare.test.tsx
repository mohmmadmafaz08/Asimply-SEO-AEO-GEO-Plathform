import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyCompareChange, comparePath, comparisonQuery, EMPTY_COMPARE_FILTERS, parseCompareSearch } from '../src/features/audit/compareParams.ts';
import { chronological, type PairRun, previousOf, resolvePair } from '../src/features/audit/comparePair.ts';
import { basisText, CLASS_COPY, classCounts, COMPARISON_CLASSES, incompatibleText, reasonText } from '../src/features/audit/comparisonModel.ts';
import { queryKeys } from '../src/lib/api/queryKeys.ts';
import { BASE_RUN, CURRENT_RUN } from './fixtures/audit-compare-fixtures.ts';
import { historyRuns, PROJECT_ID } from './fixtures/audit-fixtures.ts';
import { renderAudit } from './helpers/render-audit.tsx';

// M4.8b: comparison URL state, pair selection, wording and the overview.

const A = '0a000000-0000-4000-8000-000000000001';
const B = '0b000000-0000-4000-8000-000000000002';
const run = (id: string, created: string, overrides: Partial<PairRun> = {}): PairRun =>
  ({ id, created_at: `2026-11-${created}T09:00:00Z`, scope: 'site', status: 'succeeded', ...overrides });

test('URL state: prefixed parameters, defaults omitted, malformed values dropped', () => {
  const parsed = parseCompareSearch(new URLSearchParams(`base=${A.toUpperCase()}&current=nope&cclass=resolved,bogus,resolved&cseverity=high&csource=all&csort=title&cq=x&item=${'a'.repeat(64)}`));
  assert.equal(parsed.baseId, A);
  assert.equal(parsed.currentId, null);
  assert.deepEqual(parsed.filters, { ...EMPTY_COMPARE_FILTERS, classes: ['resolved'], severities: ['high'], query: 'x', source: 'all', sort: 'title' });
  assert.equal(parsed.item, 'a'.repeat(64));
  assert.equal(parseCompareSearch(new URLSearchParams('csource=x&csort=y')).filters.source, 'website');
  assert.equal(comparePath(PROJECT_ID), `/app/p/${PROJECT_ID}/audit/compare`);
  assert.equal(comparePath(PROJECT_ID, { baseId: A, currentId: B, filters: EMPTY_COMPARE_FILTERS }), `/app/p/${PROJECT_ID}/audit/compare?base=${A}&current=${B}`);
  // A change applies to the latest URL and keeps the rest.
  const next = applyCompareChange(new URLSearchParams(`base=${A}&current=${B}&cq=y`), (latest) => ({ filters: { ...latest.filters, classes: ['new'] } }));
  assert.equal(next.toString(), `base=${A}&current=${B}&cclass=new&cq=y`);
});

test('server filters: sorted lists, trimmed search, website by default and no source for all', () => {
  assert.deepEqual(comparisonQuery({ ...EMPTY_COMPARE_FILTERS, classes: ['resolved', 'new'], query: '  t  ' }),
    { class: ['new', 'resolved'], severity: [], category: [], q: 't', source: 'website' });
  assert.equal(comparisonQuery({ ...EMPTY_COMPARE_FILTERS, source: 'all' }).source, undefined);
});

test('runs are ordered by (created_at, id) as on the server', () => {
  const same = '2026-11-10';
  assert.ok(chronological(run(A, '10'), run(B, '10')) < 0, `ids break ties on ${same}`);
  assert.ok(chronological(run(B, '09'), run(A, '10')) < 0);
});

test('default pair: the latest succeeded run and its previous run of the same scope', () => {
  const runs = [run('0c000000-0000-4000-8000-000000000003', '12', { status: 'failed' }), run(B, '11'),
    run('0d000000-0000-4000-8000-000000000004', '10', { scope: 'homepage' }), run(A, '09')];
  assert.deepEqual(resolvePair(null, null, runs, false), { kind: 'pair', baseId: A, currentId: B, source: 'default' });
  assert.equal(previousOf(runs[1], runs)?.id, A);
  // An older partner may be on a later history page.
  assert.deepEqual(resolvePair(null, null, runs.slice(0, 2), true), { kind: 'need_more' });
  assert.deepEqual(resolvePair(null, null, runs.slice(0, 2), false), { kind: 'insufficient', eligible: 1, latest: runs[1], alternative: null });
  // The latest run has no earlier run of its scope: no default pair; the other scope's latest pair is only offered.
  const H1 = '0e000000-0000-4000-8000-000000000005';
  const mixed = [run(B, '11'), run(A, '10', { scope: 'homepage' }), run(H1, '09', { scope: 'homepage' })];
  assert.deepEqual(resolvePair(null, null, mixed, false),
    { kind: 'insufficient', eligible: 3, latest: mixed[0], alternative: { baseId: H1, currentId: A, scope: 'homepage' } });
  assert.deepEqual(resolvePair(null, null, undefined, false), { kind: 'loading' });
});

test('an explicit pair is never replaced; one side is completed, never swapped', () => {
  const runs = [run(B, '11'), run(A, '09')];
  // Even an invalid explicit pair (baseline newer) is kept as is: the server explains it.
  assert.deepEqual(resolvePair(B, A, runs, false), { kind: 'pair', baseId: B, currentId: A, source: 'explicit' });
  assert.deepEqual(resolvePair(null, B, runs, false), { kind: 'pair', baseId: A, currentId: B, source: 'completed' });
  assert.deepEqual(resolvePair(A, null, runs, false), { kind: 'pair', baseId: A, currentId: B, source: 'completed' });
  assert.deepEqual(resolvePair(null, A, runs, false), { kind: 'no_partner', side: 'baseline' });
  assert.deepEqual(resolvePair(B, null, runs, false), { kind: 'no_partner', side: 'current' });
  assert.deepEqual(resolvePair(null, '0e000000-0000-4000-8000-000000000005', runs, false), { kind: 'unknown_run' });
  assert.deepEqual(resolvePair(null, '0e000000-0000-4000-8000-000000000005', runs, true), { kind: 'need_more' });
});

test('wording: seven classes, never "fixed", unknown codes shown as recorded', () => {
  assert.deepEqual(Object.keys(CLASS_COPY).sort(), [...COMPARISON_CLASSES].sort());
  for (const copy of Object.values(CLASS_COPY)) assert.doesNotMatch(`${copy.label} ${copy.summary}`, /\bfixed\b/i);
  assert.match(CLASS_COPY.superseded.summary, /Not resolved/);
  assert.match(CLASS_COPY.not_reassessed.summary, /Not resolved/);
  assert.deepEqual(reasonText('page_failed'), { text: 'The page could not be fetched in that analysis.', known: true });
  assert.deepEqual(reasonText('a_future_reason'), { text: 'Recorded reason: a_future_reason', known: false });
  assert.equal(basisText('different_failure').known, true);
  assert.equal(incompatibleText('scope_differs').text, 'The analyses have different scopes (homepage and full site).');
  assert.deepEqual(classCounts({ resolved: 2 }), { new: 0, not_comparable_new: 0, persistent: 0, rule_changed: 0, resolved: 2, superseded: 0, not_reassessed: 0 });
});

test('cache keys carry the project, the engine, both runs and every input', () => {
  const input = { filters: { class: ['new' as const] }, sort: 'class' as const, cursor: null };
  assert.deepEqual(queryKeys.auditComparison(PROJECT_ID, 'compare-v2', A, B, input), ['audit', PROJECT_ID, 'compare', 'compare-v2', A, B, input]);
});

test('compare page: default pair in direction baseline → current, coverage and all seven classes', async () => {
  const { html, text } = await renderAudit(`/app/p/${PROJECT_ID}/audit/compare`);
  assert.match(text, /Compare analyses/);
  assert.match(html, /aria-current="page"[^>]*>Analysis History/);
  assert.ok(text.indexOf('Baseline') < text.indexOf('Current'), 'baseline first');
  assert.match(html, new RegExp(`<option value="${BASE_RUN}" selected=""`));
  assert.match(html, new RegExp(`<option value="${CURRENT_RUN}" selected=""`));
  assert.match(text, /Partial crawl/);
  assert.match(text, /The current analysis was a partial crawl: its coverage is not equivalent to a complete crawl\./);
  for (const cls of COMPARISON_CLASSES) assert.match(text, new RegExp(CLASS_COPY[cls].label));
  // Website findings by default: the provider-attributed not_comparable_new row is a limitation only.
  assert.match(html, /aria-pressed="false"[^>]*>.*?New, not comparable<\/span><span[^>]*>0</s);
  assert.doesNotMatch(text, /\bfixed\b|improve(d|ment)|%/i);
});

test('compare page: an explicit invalid pair is explained with recovery actions, not replaced', async () => {
  const swapped = await renderAudit(`/app/p/${PROJECT_ID}/audit/compare?base=${CURRENT_RUN}&current=${BASE_RUN}`);
  assert.match(swapped.text, /These analyses cannot be compared/);
  assert.match(swapped.text, /The baseline must be older than the current analysis\./);
  assert.match(swapped.html, new RegExp(`href="/app/p/${PROJECT_ID}/audit/compare\\?base=${BASE_RUN}&amp;current=${CURRENT_RUN}"`));
  const foreign = await renderAudit(`/app/p/${PROJECT_ID}/audit/compare?base=${A}&current=${B}`);
  assert.match(foreign.text, /do not exist for this project, or you do not have access to them/);
});

test('history: compare entry points and skipped pages with their reasons', async () => {
  const summary = { pages_fetched: 4, pages_failed: 1, findings_total: 3, page_findings: 3, site_findings_stored: 0, site_findings_omitted: 0,
    limitations_total: 2, pages_skipped: 3, skipped_by_reason: { robots: 2, limit: 1 } };
  const items = historyRuns.map((item) => (item.id === CURRENT_RUN ? { ...item, summary } : item));
  const { html, text } = await renderAudit(`/app/p/${PROJECT_ID}/audit/history`, undefined, (client) => client.setQueryData(queryKeys.runHistory(PROJECT_ID),
    { pages: [{ items, total: items.length, hasMore: false, nextCursor: null, snapshot: 'final' }], pageParams: [null] }));
  assert.match(text, /Compare analyses/);
  assert.match(html, new RegExp(`href="/app/p/${PROJECT_ID}/audit/compare\\?base=${BASE_RUN}&amp;current=${CURRENT_RUN}"`));
  assert.match(text, /3 skipped/);
  assert.match(text, /Blocked by robots\.txt: 2 · Page limit of the analysis reached: 1/);
  // Website issues and limitations stay apart.
  assert.match(text, /3 website issues 2 limitations/);
});

test('history: a run whose previous run is on a later page still offers the comparison (baseline found there)', async () => {
  const current = historyRuns.find((item) => item.id === CURRENT_RUN)!;
  const seed = (hasMore: boolean) => (client: Parameters<NonNullable<Parameters<typeof renderAudit>[2]>>[0]) => client.setQueryData(
    queryKeys.runHistory(PROJECT_ID), { pages: [{ items: [current], total: 2, hasMore, nextCursor: hasMore ? 'next' : null, snapshot: 'final' }], pageParams: [null] });
  const more = await renderAudit(`/app/p/${PROJECT_ID}/audit/history`, undefined, seed(true));
  assert.match(more.html, new RegExp(`href="/app/p/${PROJECT_ID}/audit/compare\\?current=${CURRENT_RUN}"[^>]*>Compare with previous`));
  const last = await renderAudit(`/app/p/${PROJECT_ID}/audit/history`, undefined, seed(false));
  assert.doesNotMatch(last.text, /Compare with previous/);
});

// M4.8c: the explorer.

test('explorer: website findings by default, exact totals, the limitations stay visible with their count', async () => {
  const { html, text } = await renderAudit(`/app/p/${PROJECT_ID}/audit/compare?base=${BASE_RUN}&current=${CURRENT_RUN}`);
  assert.match(text, /Compared findings/);
  assert.match(text, /Showing 1–25 of 26 matching changes/);
  assert.match(html, /<input type="radio"[^>]*checked=""[^>]*>Website findings<span[^>]*>26</);
  assert.match(text, /Analysis limitations 2 /);
  assert.match(text, /2 analysis limitations match these filters and are not shown/);
  assert.match(html, /aria-label="Compared findings"/);
  assert.match(html, /<nav[^>]*aria-label="Compared findings"/);
});

test('explorer: filters from the URL reach the server and the counts follow them', async () => {
  const url = `/app/p/${PROJECT_ID}/audit/compare?base=${BASE_RUN}&current=${CURRENT_RUN}&cclass=superseded,resolved&csource=all&cq=page`;
  const { html, text } = await renderAudit(url);
  assert.match(text, /Showing 1–2 of 2 matching changes/);
  assert.match(html, /aria-pressed="true"[^>]*>Superseded/);
  assert.doesNotMatch(text, /analysis limitations? match(es)? these filters and (is|are) not shown/);
  assert.match(text, /describe what an analysis could not assess/);
  const none = await renderAudit(`/app/p/${PROJECT_ID}/audit/compare?base=${BASE_RUN}&current=${CURRENT_RUN}&cq=nothing-matches`);
  assert.match(none.text, /No compared findings match the selected filters\./);
});

test('explorer rows: class in words, both sides, masked addresses as text, a details link per row', async () => {
  const { html, text } = await renderAudit(`/app/p/${PROJECT_ID}/audit/compare?base=${BASE_RUN}&current=${CURRENT_RUN}&cclass=superseded,not_reassessed,resolved&csource=all`);
  assert.match(text, /Different failure/);
  assert.match(text, /Not reassessed/);
  assert.match(text, /Not detected/);
  assert.match(html, new RegExp(`href="/app/p/${PROJECT_ID}/audit/compare\\?base=${BASE_RUN}&amp;current=${CURRENT_RUN}&amp;cclass=[^"]*&amp;item=6{64}"`));
  assert.doesNotMatch(html, /<a[^>]*href="https?:/);
});
