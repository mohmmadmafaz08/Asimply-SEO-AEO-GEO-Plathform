import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getAuditOverview, getFinding, getFindings, getHistory, getPages, getRun } from '../src/lib/api/auditApi.ts';
import { getComparison, getLinkTargets } from '../src/lib/api/auditComparisonApi.ts';
import { queryKeys } from '../src/lib/api/queryKeys.ts';
import { COMPARISON_ENGINE, samePair } from '../src/features/audit/useComparison.ts';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const RUN = '22222222-2222-4222-8222-222222222222';
const PAGE = '33333333-3333-4333-8333-333333333333';
const FINDING = '44444444-4444-4444-8444-444444444444';

type Call = { fn: string; args: Record<string, unknown>; signal?: AbortSignal };

/** A stand-in for supabase.rpc() that records each call and answers with a fixed response. Test-only. */
function rpcClient(response: { data?: unknown; error?: { message: string } | null }) {
  const calls: Call[] = [];
  const client = {
    rpc(fn: string, args: Record<string, unknown>) {
      const call: Call = { fn, args };
      calls.push(call);
      const result = Promise.resolve({ data: response.data ?? null, error: response.error ?? null });
      return Object.assign(result, { abortSignal: (signal: AbortSignal) => { call.signal = signal; return result; } });
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

const LIST = { status: 'ok', snapshot: 'final', total: 1, returned: 1, has_more: false, next_cursor: null, limit: 25 };
const FINDING_ITEM = {
  id: FINDING, rule_id: 'canonical.points_to_non_200', rule_version: 2, category: 'canonical', severity: 'high', title: 'Canonical target is missing',
  description: 'https://example.test/a?token=***', recommendation: 'Point it elsewhere.', attribution: 'website', origin: 'site_rule',
  scope: 'page', evidence_level: 'observed', page: { id: PAGE, url: 'https://example.test/', http_status: 200, fetch_status: 'fetched' }, affected_pages: 0,
  detected_at: '2026-12-03T10:00:00Z',
};
const SITE_ITEM = { ...FINDING_ITEM, id: '55555555-5555-4555-8555-555555555555', rule_id: 'metadata.title.duplicate', category: 'international', scope: 'site', page: null, affected_pages: 3 };

test('a run is read only within its project, so a foreign run ID returns nothing', async () => {
  const ops: unknown[][] = [];
  const builder: Record<string, unknown> = {};
  for (const op of ['select', 'eq']) builder[op] = (...args: unknown[]) => { ops.push([op, ...args]); return builder; };
  builder.maybeSingle = () => Promise.resolve({ data: null, error: null });
  const client = { from: (table: string) => { ops.push(['from', table]); return builder; } } as unknown as SupabaseClient;
  const result = await getRun(PROJECT, RUN, client);
  assert.deepEqual([result.ok, result.data], [true, null]);
  assert.deepEqual(ops.filter(([op]) => op === 'eq'), [['eq', 'id', RUN], ['eq', 'project_id', PROJECT]]);
});

test('malformed IDs, limits and cursors never reach the database', async () => {
  const { client, calls } = rpcClient({ data: { ...LIST, items: [] } });
  assert.deepEqual((await getFindings('not-a-uuid', RUN, {}, { client })).data, null);
  assert.deepEqual((await getPages(PROJECT, '../..', {}, { client })).data, null);
  assert.deepEqual((await getFinding(PROJECT, RUN, "x' or 1=1", { client })).data, null);
  assert.equal((await getFindings(PROJECT, RUN, { limit: 101 }, { client })).error?.code, 'INVALID_LIMIT');
  assert.equal((await getFindings(PROJECT, RUN, { limit: 0 }, { client })).error?.code, 'INVALID_LIMIT');
  assert.equal((await getFindings(PROJECT, RUN, { cursor: 'not a cursor!' }, { client })).error?.code, 'INVALID_CURSOR');
  assert.equal((await getHistory(PROJECT, { cursor: 'x'.repeat(401) }, { client })).error?.code, 'INVALID_CURSOR');
  assert.equal(calls.length, 0);
});

test('findings are one bounded server page: filters compacted, defaults applied, abortable', async () => {
  const { client, calls } = rpcClient({ data: { ...LIST, items: [FINDING_ITEM] } });
  const controller = new AbortController();
  const result = await getFindings(PROJECT, RUN, {
    filters: { severity: ['high'], category: [], q: '  token  ', attribution: undefined }, cursor: 'abc_-1',
  }, { client, signal: controller.signal });
  assert.deepEqual(calls[0].fn, 'audit_findings');
  assert.deepEqual(calls[0].args, {
    p_project_id: PROJECT, p_run_id: RUN, p_filters: { severity: ['high'], q: 'token' }, p_sort: 'severity', p_cursor: 'abc_-1', p_limit: 25,
  });
  assert.equal(calls[0].signal, controller.signal, 'a superseded request can be cancelled');
  assert.ok(result.ok && result.data);
  assert.deepEqual([result.data.total, result.data.hasMore, result.data.nextCursor, result.data.snapshot], [1, false, null, 'final']);
  assert.equal(result.data.items[0].description, 'https://example.test/a?token=***', 'masked text is shown as the server sent it');
});

test('site findings without a page and every stored category are accepted (both were dropped or rejected before M4.6)', async () => {
  const { client } = rpcClient({ data: { ...LIST, total: 2, returned: 2, items: [FINDING_ITEM, SITE_ITEM] } });
  const result = await getFindings(PROJECT, RUN, {}, { client });
  assert.ok(result.ok && result.data);
  assert.deepEqual(result.data.items.map((item) => [item.scope, item.category, item.page?.id ?? null]),
    [['page', 'canonical', PAGE], ['site', 'international', null]]);
});

test('not_found (unknown id, other project or tenant) is null, never an error or data', async () => {
  const { client } = rpcClient({ data: { status: 'not_found' } });
  assert.deepEqual(await getFindings(PROJECT, RUN, {}, { client }), { ok: true, data: null, meta: undefined });
  assert.deepEqual((await getAuditOverview(PROJECT, RUN, { client })).data, null);
  assert.deepEqual((await getFinding(PROJECT, RUN, FINDING, { client })).data, null);
});

test('invalid or oversized responses are rejected instead of rendered', async () => {
  const bad = rpcClient({ data: { ...LIST, items: [{ ...FINDING_ITEM, severity: 'catastrophic' }] } });
  assert.equal((await getFindings(PROJECT, RUN, {}, { client: bad.client })).error?.code, 'INVALID_AUDIT_DATA');
  const huge = rpcClient({ data: { ...LIST, total: 101, items: Array.from({ length: 101 }, () => FINDING_ITEM) } });
  assert.equal((await getFindings(PROJECT, RUN, {}, { client: huge.client })).error?.code, 'INVALID_AUDIT_DATA', 'at most 100 items per page');
});

test('rejected input keeps the server code (a stale cursor resets pagination); other errors are retryable', async () => {
  const stale = rpcClient({ error: { message: 'INVALID_CURSOR: the cursor row is no longer in this result' } });
  const result = await getFindings(PROJECT, RUN, { cursor: 'abc' }, { client: stale.client });
  assert.deepEqual(result.error, { code: 'INVALID_CURSOR', message: 'the cursor row is no longer in this result', retryable: false });
  const down = rpcClient({ error: { message: 'canceling statement due to statement timeout' } });
  assert.deepEqual((await getPages(PROJECT, RUN, {}, { client: down.client })).error?.code, 'AUDIT_QUERY_FAILED');
  assert.equal((await getPages(PROJECT, RUN, {}, { client: down.client })).error?.retryable, true);
});

test('finding detail carries the bounded, redacted evidence', async () => {
  const { client, calls } = rpcClient({ data: { status: 'ok', snapshot: 'final', finding: { ...FINDING_ITEM, evidence: { chain: [{ url: 'https://example.test/?sig=***' }] } } } });
  const result = await getFinding(PROJECT, RUN, FINDING, { client });
  assert.deepEqual(calls[0].args, { p_project_id: PROJECT, p_run_id: RUN, p_finding_id: FINDING });
  assert.deepEqual(result.data?.evidence, { chain: [{ url: 'https://example.test/?sig=***' }] });
});

test('history pages with the server cursor', async () => {
  const run = {
    id: RUN, scope: 'site', status: 'succeeded', stage: 'completed', error_code: null, error_message: null, partial: true, pages_done: 10,
    findings_count: 4, created_at: '2026-12-03T10:00:00Z', started_at: null, finished_at: null,
    summary: { pages_fetched: 3, pages_failed: 0, findings_total: 5, page_findings: 3, site_findings_stored: 1, site_findings_omitted: 0, limitations_total: 1 },
  };
  const { client, calls } = rpcClient({ data: { status: 'ok', items: [run], total: 30, returned: 1, has_more: true, next_cursor: 'nxt', limit: 20 } });
  const result = await getHistory(PROJECT, { cursor: 'prev', limit: 20 }, { client });
  assert.deepEqual(calls[0].args, { p_project_id: PROJECT, p_filters: {}, p_cursor: 'prev', p_limit: 20 });
  assert.deepEqual([result.data?.nextCursor, result.data?.items[0].summary?.limitations_total], ['nxt', 1]);
});

test('link targets and comparisons use their own bounded contracts', async () => {
  const target = { id: 7, url: 'https://example.test/gone', state: 'done', outcome: 'confirmed_broken', error_code: null, http_status: 404,
    final_url: null, broken_via_redirect: false, requests: 2, observations: 2, referring_pages: 3 };
  const links = rpcClient({ data: { ...LIST, items: [target] } });
  const result = await getLinkTargets(PROJECT, RUN, { filters: { outcome: ['confirmed_broken'] } }, { client: links.client });
  assert.equal(links.calls[0].fn, 'audit_link_targets');
  assert.equal(result.data?.items[0].referring_pages, 3);

  const refused = rpcClient({ data: { status: 'incompatible', reason: 'base_not_older' } });
  assert.deepEqual((await getComparison(PROJECT, RUN, PAGE, {}, { client: refused.client })).data, { kind: 'incompatible', reason: 'base_not_older' });
  const compared = rpcClient({ data: {
    status: 'ok', limit: 25, total: 1, returned: 1, has_more: false, next_cursor: null,
    runs: { base: { id: RUN, created_at: '2026-12-01T10:00:00Z', partial: false, manifest: 'recorded' },
      compared: { id: PAGE, created_at: '2026-12-02T10:00:00Z', partial: true, manifest: 'recorded' } },
    coverage: { base_pages: 10, compared_pages: 9, base_pages_reassessed: 9, extractor_compatible: true, limitations: ['compared_run_partial'] },
    counts: { total: 1, by_class: { not_reassessed: 1 }, reasons: { page_not_crawled: 1 }, attribution_changed: 0 },
    items: [{ fingerprint: 'a'.repeat(64), class: 'not_reassessed', basis: null, reason: 'page_not_crawled', rule_id: 'content.thin',
      base_rule_version: 1, rule_version: null, severity: 'low', category: 'content', title: 'Little text content', scope: 'page',
      page_url: 'https://example.test/x', base_attribution: 'website', attribution: null, base_finding_id: FINDING, finding_id: null }],
  } });
  const comparison = await getComparison(PROJECT, RUN, PAGE, { filters: { class: ['not_reassessed'] } }, { client: compared.client });
  assert.ok(comparison.ok && comparison.data?.kind === 'ok');
  assert.deepEqual(comparison.data.comparison.coverage.limitations, ['compared_run_partial']);
  assert.deepEqual(compared.calls[0].args.p_filters, { class: ['not_reassessed'] });
  assert.equal(compared.calls[0].args.p_sort, 'class', 'an older-style call still sends the default sort');
});

test('M4.8a: comparison search, source and sort are sent; the new fields are parsed and stay optional', async () => {
  const runs = { base: { id: RUN, created_at: '2026-12-01T10:00:00Z', partial: false, manifest: 'recorded', scope: 'site', engine_version: 'v2' },
    compared: { id: PAGE, created_at: '2026-12-02T10:00:00Z', partial: false, manifest: null, scope: 'site', engine_version: null } };
  const item = { fingerprint: 'b'.repeat(64), class: 'superseded', basis: 'different_failure', reason: null, rule_id: 'availability.not_found',
    base_rule_version: 1, rule_version: null, severity: 'high', category: 'availability', title: 'Page not found', scope: 'page',
    page_url: 'https://example.test/old', base_attribution: 'website', attribution: null, base_finding_id: FINDING, finding_id: null,
    base_page_id: PAGE, page_id: null, base_evidence_level: 'confirmed', evidence_level: null };
  const client = rpcClient({ data: {
    status: 'ok', sort: 'severity', limit: 25, total: 1, returned: 1, has_more: false, next_cursor: null, runs,
    coverage: { base_pages: 10, compared_pages: 10, base_pages_reassessed: 10, extractor_compatible: true, limitations: [] },
    counts: { total: 3, by_class: { superseded: 1, persistent: 2 }, reasons: {}, attribution_changed: 1,
      matched_by_class: { superseded: 1 }, matched_by_source: { website: 1, limitations: 0 } },
    items: [item],
  } });
  const result = await getComparison(PROJECT, RUN, PAGE, { filters: { q: '  /old  ', source: 'website', severity: [] }, sort: 'severity', limit: 25 },
    { client: client.client });
  assert.ok(result.ok && result.data?.kind === 'ok');
  assert.deepEqual(client.calls[0].args.p_filters, { q: '/old', source: 'website' }, 'blank search trimmed, empty lists dropped');
  assert.equal(client.calls[0].args.p_sort, 'severity');
  assert.deepEqual(result.data.comparison.counts.matched_by_source, { website: 1, limitations: 0 });
  assert.equal(result.data.comparison.items[0].base_page_id, PAGE);
  assert.equal(result.data.comparison.runs.compared.engine_version, null, 'not recorded stays null');
});

test('M4.8a: comparison cache keys hold project, engine, both runs and the input; placeholders only within one pair', () => {
  const input = { filters: { class: ['new' as const], fingerprint: ['c'.repeat(64)] }, sort: 'class' as const, cursor: null };
  const key = queryKeys.auditComparison(PROJECT, COMPARISON_ENGINE, RUN, PAGE, input);
  assert.deepEqual(key, ['audit', PROJECT, 'compare', COMPARISON_ENGINE, RUN, PAGE, input]);
  const otherFilters = queryKeys.auditComparison(PROJECT, COMPARISON_ENGINE, RUN, PAGE, { ...input, cursor: 'x' });
  assert.equal(samePair(otherFilters, key), true, 'another page or filter of the same pair may stay on screen while loading');
  assert.equal(samePair(queryKeys.auditComparison(PROJECT, COMPARISON_ENGINE, FINDING, PAGE, input), key), false, 'another baseline never');
  assert.equal(samePair(queryKeys.auditComparison(PROJECT, COMPARISON_ENGINE, RUN, FINDING, input), key), false, 'another current run never');
  assert.equal(samePair(queryKeys.auditComparison(FINDING, COMPARISON_ENGINE, RUN, PAGE, input), key), false, 'another project never');
  assert.equal(samePair(queryKeys.auditComparison(PROJECT, 'compare-v3', RUN, PAGE, input), key), false, 'another engine never');
  assert.equal(samePair(undefined, key), false);
});
