import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSeoQuery, getSeoRows, getSeoStatus, type SeoScope } from '../src/lib/api/seoApi.ts';
import { parseTags, normalizeKeyword } from '../src/lib/api/seoKeywords.ts';
import type { SeoPerformance, SeoStatus } from '../src/lib/api/seoSchemas.ts';
import { addDays, formatRange, lastFinalDate, reportingRange } from '../src/features/seo/dateRange.ts';
import { delta, formatCount, formatCtr, formatPosition, NOT_AVAILABLE } from '../src/features/seo/format.ts';
import { applySeoChange, parseSeoSearch, seoPath } from '../src/features/seo/seoParams.ts';
import { listScope, searchDataReason, type SeoView } from '../src/features/seo/view.ts';
import { trendPoints } from '../src/features/seo/components/TrendChart.tsx';
import { evidenceRows, formatEvidence } from '../src/features/seo/details/evidence.ts';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const HASH = 'a'.repeat(64);

function status(overrides: Partial<SeoStatus> = {}): SeoStatus {
  return { status: 'ok', connection: null, sync: null, data: [], insights: null, settings: null, inspections: null, audit: null, ...overrides };
}

function view(overrides: Partial<SeoView> = {}): SeoView {
  return {
    projectId: PROJECT, organizationId: PROJECT, canEdit: true, status: status(), configured: true,
    search: parseSeoSearch(new URLSearchParams()), update: () => undefined, onConnect: () => undefined,
    webScope: null, typeScope: null, href: () => '/', ...overrides,
  };
}

const connection = (state: 'authorized' | 'active' | 'reauth_required' | 'disconnected'): NonNullable<SeoStatus['connection']> => ({
  status: state, property_url: state === 'active' ? 'sc-domain:example.com' : null, property_type: state === 'active' ? 'domain' : null,
  permission_level: null, connected_at: '2026-12-01T00:00:00Z', property_selected_at: null, last_sync_at: null, last_error_code: null,
  last_error_at: null, disconnected_at: null,
});

test('URL state: defaults, invalid values and allowlisted lists', () => {
  const search = parseSeoSearch(new URLSearchParams('days=13&type=shopping&view=x&intent=commercial,bogus&query=xyz&rec=not-a-uuid&saved=yes'));
  assert.equal(search.days, 28);
  assert.equal(search.type, 'web');
  assert.equal(search.view, 'queries');
  assert.equal(search.compare, true);
  assert.deepEqual(search.intent, ['commercial']);
  assert.equal(search.query, null, 'a detail id must be a 64-character digest');
  assert.equal(search.rec, null);
  assert.equal(search.saved, true);
  assert.equal(parseSeoSearch(new URLSearchParams('compare=none&days=90')).compare, false);
  assert.equal(parseSeoSearch(new URLSearchParams(`query=${HASH}`)).query, HASH);
});

test('URL changes drop defaults and keep only the reporting scope between tabs', () => {
  const next = applySeoChange(new URLSearchParams('days=90&q=shoes'), { days: 28, q: '', intent: ['commercial'], recType: ['low_ctr'], compare: false });
  assert.equal(next.get('days'), null);
  assert.equal(next.get('q'), null);
  assert.equal(next.get('intent'), 'commercial');
  assert.equal(next.get('rtype'), 'low_ctr');
  assert.equal(next.get('compare'), 'none');
  const path = seoPath(PROJECT, 'keywords', new URLSearchParams('days=90&type=image&q=shoes&query=abc'));
  assert.match(path, /\/seo\/keywords\?/);
  assert.match(path, /days=90/);
  assert.match(path, /type=image/);
  assert.doesNotMatch(path, /q=|query=/);
  assert.doesNotMatch(seoPath(PROJECT), /overview/);
});

test('reporting ranges end at the last collected final day and compare with the period right before', () => {
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.deepEqual(reportingRange('2026-12-03', 28, true),
    { start: '2026-11-06', end: '2026-12-03', compareStart: '2026-10-09', compareEnd: '2026-11-05' });
  assert.deepEqual(reportingRange('2026-12-03', 7, false), { start: '2026-11-27', end: '2026-12-03', compareStart: null, compareEnd: null });
  const s = status({ data: [{ search_type: 'web', first_date: '2026-09-01', last_date: '2026-12-03', days_fetched: 94 }] });
  assert.equal(lastFinalDate(s, 'web'), '2026-12-03');
  assert.equal(lastFinalDate(s, 'image'), null);
  assert.equal(formatRange('2026-11-06', '2026-12-03'), 'Nov 6 – Dec 3, 2026');
});

test('formatting never turns unavailable data into zero', () => {
  assert.equal(formatCount(null), NOT_AVAILABLE);
  assert.equal(formatCount(0), '0');
  assert.equal(formatCount(123456, true), '123.5K');
  assert.equal(formatCtr(null), NOT_AVAILABLE);
  assert.equal(formatCtr(0.0534), '5.3%');
  assert.equal(formatCtr(0.25), '25%');
  assert.equal(formatPosition(undefined), NOT_AVAILABLE);
  assert.equal(formatPosition(3.456), '3.5');
});

test('deltas: position improves when it decreases; missing comparisons are not zero', () => {
  assert.equal(delta(4.2, 6.0, 'position').direction, 'better');
  assert.equal(delta(8, 6, 'position').direction, 'worse');
  assert.equal(delta(120, 100, 'count').text, '+20 (+20%)');
  assert.equal(delta(80, 100, 'count').direction, 'worse');
  assert.equal(delta(0.05, 0.04, 'ctr').text, '+1.0 pt');
  assert.equal(delta(10, null, 'count').direction, 'none');
  assert.equal(delta(null, 10, 'count').text, NOT_AVAILABLE);
  assert.equal(delta(10, 10, 'count').direction, 'same');
});

test('trend points derive CTR per day and keep days without data as gaps', () => {
  const day = (offset: number, clicks: number | null, impressions: number | null): SeoPerformance['series'][number] => ({
    offset, date: addDays('2026-12-01', offset), fetched: clicks !== null, clicks, impressions, position: clicks === null ? null : 4.5,
    previous_date: addDays('2026-11-01', offset), previous_fetched: true, previous_clicks: 2, previous_impressions: 40, previous_position: 6,
  });
  const series = [day(0, 5, 100), day(1, null, null), day(2, 0, 0)];
  const ctr = trendPoints(series, 'ctr');
  assert.equal(ctr[0].current, 0.05);
  assert.equal(ctr[1].current, null, 'a day that was not collected is a gap');
  assert.equal(ctr[2].current, null, 'CTR is undefined without impressions');
  assert.equal(ctr[0].previous, 0.05);
  assert.equal(trendPoints(series, 'position')[1].current, null);
  assert.equal(trendPoints(series, 'clicks')[2].current, 0, 'a collected day with no clicks is a real zero');
});

test('evidence rows are labelled and formatted by metric', () => {
  const rows = evidenceRows({ ctr: 0.012, bucket_median_ctr: 0.05, position: 3.27, impressions: 4200, threshold_factor: 0.5,
    in_search_queries: false, title: null, pages: [{ page: '/a', share: 0.4 }] });
  const byKey = Object.fromEntries(rows.map((row) => [row.key, row]));
  assert.equal(byKey.ctr.label, 'CTR');
  assert.equal(byKey.ctr.value, '1.2%');
  assert.equal(byKey.bucket_median_ctr.value, '5.0%');
  assert.equal(byKey.position.value, '3.3');
  assert.equal(byKey.impressions.value, '4,200');
  assert.equal(byKey.threshold_factor.value, '0.50');
  assert.equal(byKey.in_search_queries.value, 'No');
  assert.equal(byKey.title.value, 'Not available');
  assert.equal(byKey.pages.value, 'page /a, share 40%');
  assert.equal(formatEvidence('h1', []), 'None');
});

test('tags and keywords are normalized and validated before a request', () => {
  assert.deepEqual(parseTags(' Pricing,  priority , pricing,'), { tags: ['pricing', 'priority'], error: null });
  assert.match(parseTags('ok, !bad').error ?? '', /not a valid tag/);
  assert.match(parseTags(Array.from({ length: 11 }, (_, index) => `t${index}`).join(',')).error ?? '', /at most 10/);
  assert.equal(normalizeKeyword('  Running   SHOES '), 'running shoes');
});

test('lists without Search Console data use a range ending three days ago and explain why metrics are missing', () => {
  const scope = listScope(view(), new Date('2026-12-06T10:00:00Z'));
  assert.deepEqual(scope, { searchType: 'web', range: { start: '2026-11-06', end: '2026-12-03', compareStart: null, compareEnd: null } });
  const web: SeoScope = { searchType: 'web', range: reportingRange('2026-12-01', 28, true) };
  assert.equal(listScope(view({ webScope: web })), web);
  assert.match(searchDataReason(view({ configured: false })) ?? '', /not configured/);
  assert.match(searchDataReason(view()) ?? '', /not connected/);
  assert.match(searchDataReason(view({ status: status({ connection: connection('reauth_required') }) })) ?? '', /reconnected/);
  assert.match(searchDataReason(view({ status: status({ connection: connection('authorized') }) })) ?? '', /property/);
  assert.match(searchDataReason(view({ status: status({ connection: connection('active') }) })) ?? '', /No final/);
  assert.equal(searchDataReason(view({ webScope: web })), null);
});

type Call = { fn: string; args: Record<string, unknown> };
function rpcClient(data: unknown) {
  const calls: Call[] = [];
  const client = {
    rpc(fn: string, args: Record<string, unknown>) {
      calls.push({ fn, args });
      const result = Promise.resolve({ data, error: null });
      return Object.assign(result, { abortSignal: () => result });
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

test('SEO reads validate input before calling and map not found to null', async () => {
  const scope: SeoScope = { searchType: 'web', range: reportingRange('2026-12-01', 7, false) };
  const { client, calls } = rpcClient({ status: 'not_found' });
  assert.equal((await getSeoStatus(PROJECT, { client })).data, null);
  assert.equal((await getSeoQuery(PROJECT, scope, 'not-a-digest', { client })).ok, false);
  const badRange: SeoScope = { searchType: 'web', range: { ...scope.range, start: '01/12/2026' } };
  assert.equal((await getSeoRows(PROJECT, badRange, 'query', { filters: {}, sort: 'clicks', cursor: null }, { client })).error?.code, 'INVALID_RANGE');
  assert.equal(calls.length, 1, 'invalid input never reaches the database');
  await getSeoRows(PROJECT, scope, 'query', { filters: { q: 'shoes', intent: [] }, sort: 'ctr', cursor: null, limit: 50 }, { client });
  const sent = calls[1];
  assert.equal(sent.fn, 'seo_rows');
  assert.equal(sent.args.p_dimension, 'query');
  assert.equal(sent.args.p_start, scope.range.start);
  assert.equal(sent.args.p_compare_start, null);
  assert.equal(sent.args.p_sort, 'ctr');
});

test('SEO responses that do not match the schema are rejected, not shown', async () => {
  const { client } = rpcClient({ status: 'ok', connection: null, sync: null, data: [{ search_type: 'web', first_date: 'yesterday', last_date: '2026-12-01', days_fetched: 1 }],
    insights: null, audit: null });
  const result = await getSeoStatus(PROJECT, { client });
  assert.equal(result.ok, false);
});

test('seo-v2: change URL state, v1 rows without effort, and the new response shapes', async () => {
  const { recommendationSchema, changesSchema, pageDetailSchema } = await import('../src/lib/api/seoSchemas.ts');
  const parsed = parseSeoSearch(new URLSearchParams('change=lost&cdim=page&view=opportunities&rtype=content_gap,indexing_conflict,bogus'));
  assert.equal(parsed.change, 'lost');
  assert.equal(parsed.cdim, 'page');
  assert.equal(parsed.view, 'opportunities');
  assert.deepEqual(parsed.recType, ['content_gap', 'indexing_conflict']);
  assert.equal(parseSeoSearch(new URLSearchParams('change=everything&cdim=x')).change, 'losses');
  assert.equal(applySeoChange(new URLSearchParams(), { change: 'losses', cdim: 'query' }).toString(), '', 'defaults are not written');

  const v1 = { id: '00000000-0000-4000-8000-000000000001', fingerprint: HASH, type: 'low_ctr', engine_version: 'seo-v1', status: 'open',
    priority: 'high', priority_basis: 'x', subject_kind: 'query', subject_query: 'q', subject_topic: null, subject_page: null, page_key: null,
    audit_page_id: null, title: 't', explanation: 'e', next_action: 'n', limitations: [], evidence: {}, sources: ['search_console'],
    period_start: null, period_end: null, compare_start: null, compare_end: null, first_detected_at: 'x', last_detected_at: 'x' };
  const old = recommendationSchema.parse(v1);
  assert.equal(old.effort, null);
  assert.equal(old.validation, null);
  assert.deepEqual(old.related, []);
  const v2 = recommendationSchema.parse({ ...v1, type: 'internal_link', sources: ['site_links', 'url_inspection'], effort: 'low',
    validation: 'v', related: [{ type: 'content_gap', title: 'g', relation: 'same_page' }] });
  assert.equal(v2.effort, 'low');
  assert.ok(!recommendationSchema.safeParse({ ...v1, effort: 'tiny' }).success);

  const coverage = { days_in_range: 28, days_fetched: 28, days_truncated: 0 };
  const totals = { start: '2026-11-05', end: '2026-12-02', days_in_range: 28, days_fetched: 28, clicks: 100, impressions: 1000 };
  const changes = changesSchema.parse({ status: 'ok', dimension: 'query', kind: 'losses', min_impressions: 10, coverage, previous_coverage: coverage,
    comparable: true, property: totals, property_previous: totals,
    row_sums: { current_clicks: 60, current_impressions: 900, previous_clicks: 80, previous_impressions: 950 },
    counts: { gains: 1, losses: 2, new: 0, lost: 1, unchanged: 3 }, items: [], total: 2, has_more: false, next_cursor: null, limit: 25, returned: 0 });
  const { unattributedShare } = await import('../src/features/seo/components/ChangesPanel.tsx');
  assert.equal(unattributedShare(changes), 0.4, '40% of clicks belong to queries Google does not list');
  assert.equal(unattributedShare({ ...changes, dimension: 'page' }), null);
  assert.equal(unattributedShare({ ...changes, property: { ...totals, clicks: null } }), null, 'no totals, no share');

  const page = pageDetailSchema.safeParse({ status: 'ok', page_key: HASH, url: 'https://example.com/', source: 'audit', current: null, previous: null,
    coverage, series: [], queries: [], audit: null, recommendations: [] });
  assert.ok(page.success && page.data.inspection === null, 'pages without an inspection read as not inspected');
});

test('seo-v2: threshold form keeps empty fields as defaults and refuses values out of bounds', async () => {
  const { thresholdOverrides } = await import('../src/features/seo/components/ThresholdSettings.tsx');
  assert.deepEqual(thresholdOverrides({ min_query_impressions: '40', change_drop_ratio: '0.5', striking_max_position: '' }),
    { overrides: { min_query_impressions: 40, change_drop_ratio: 0.5 }, invalid: [] });
  assert.equal(thresholdOverrides({ min_query_impressions: '5' }).invalid.length, 1);
  assert.equal(thresholdOverrides({ min_query_impressions: '40.5' }).invalid.length, 1, 'counts are whole numbers');
  assert.equal(thresholdOverrides({ change_drop_ratio: 'abc' }).invalid.length, 1);
  const { googleState } = await import('../src/features/seo/details/GoogleIndexing.tsx');
  assert.equal(googleState('INDEXING_ALLOWED'), 'Indexing allowed');
  assert.equal(googleState(null), 'Not reported');
});
