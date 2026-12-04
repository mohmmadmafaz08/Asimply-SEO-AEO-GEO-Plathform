import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getAuditOverview, getFindings, getPage } from '../src/lib/api/auditApi.ts';
import { getLinkReferrers, getPageInlinks } from '../src/lib/api/auditComparisonApi.ts';
import { EVIDENCE_LABELS, EVIDENCE_LEVELS } from '../src/features/audit/evidenceLevels.ts';
import { groupOutcomeCounts, LINK_GROUP_LABELS, LINK_OUTCOMES, linkOutcome } from '../src/features/audit/linkOutcomes.ts';

// M4.7a data layer: evidence levels, link-outcome copy and the new response contracts.

const PROJECT = '11111111-1111-4111-8111-111111111111';
const RUN = '22222222-2222-4222-8222-222222222222';
const PAGE = '33333333-3333-4333-8333-333333333333';

function rpcClient(data: unknown) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const client = {
    rpc(fn: string, args: Record<string, unknown>) {
      calls.push({ fn, args });
      const result = Promise.resolve({ data, error: null });
      return Object.assign(result, { abortSignal: () => result });
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

const LIST = { status: 'ok', snapshot: 'final', total: 1, returned: 1, has_more: false, next_cursor: null, limit: 25 };

const FINDING = {
  id: PAGE, rule_id: 'links.internal.broken', rule_version: 1, category: 'links', severity: 'high', title: 'T', description: 'D',
  recommendation: 'R', attribution: 'website', origin: 'site_rule', scope: 'site', evidence_level: 'observed', page: null,
  affected_pages: 2, detected_at: '2026-12-04T10:00:00Z',
};

test('evidence levels come from the server: a finding without one, or with an unknown one, is refused (never guessed)', async () => {
  const ok = await getFindings(PROJECT, RUN, { filters: { evidence: ['confirmed'] } }, { client: rpcClient({ ...LIST, items: [FINDING] }).client });
  assert.equal(ok.data?.items[0].evidence_level, 'observed', 'shown as the server derived it, whatever the catalog says about the rule');
  const { evidence_level: _level, ...withoutLevel } = FINDING;
  for (const item of [withoutLevel, { ...FINDING, evidence_level: 'certain' }]) {
    const refused = await getFindings(PROJECT, RUN, {}, { client: rpcClient({ ...LIST, items: [item] }).client });
    assert.equal(refused.error?.code, 'INVALID_AUDIT_DATA');
  }
});

test('the level filter is sent to the server with the other filters (it covers the whole result, not a page)', async () => {
  const { client, calls } = rpcClient({ ...LIST, items: [] });
  await getFindings(PROJECT, RUN, { filters: { evidence: ['confirmed', 'observed'], severity: ['high'] } }, { client });
  assert.deepEqual(calls[0].args.p_filters, { evidence: ['confirmed', 'observed'], severity: ['high'] });
});

test('evidence labels explain each level; limitations never read as website problems; confirmed means two checks', () => {
  assert.deepEqual([...EVIDENCE_LEVELS].sort(), Object.keys(EVIDENCE_LABELS).sort());
  assert.match(EVIDENCE_LABELS.confirmed.meaning, /two checks/);
  assert.match(EVIDENCE_LABELS.observed.meaning, /one observation/);
  assert.match(EVIDENCE_LABELS.limitation.meaning, /not necessarily a problem with the website/);
  assert.match(EVIDENCE_LABELS.advisory.meaning, /Check before acting/);
});
test('link outcomes: only confirmed_broken is called broken; every stored outcome has copy and a group', () => {
  for (const outcome of LINK_OUTCOMES) {
    const copy = linkOutcome(outcome);
    if (outcome === 'confirmed_broken') assert.match(copy.label, /broken/i);
    else assert.doesNotMatch(`${copy.label} ${LINK_GROUP_LABELS[copy.group]}`, /broken/i, outcome);
    assert.ok(copy.explanation.length > 10, outcome);
  }
  for (const outcome of ['access_restricted', 'temporarily_unreachable']) assert.match(linkOutcome(outcome).explanation, /not a broken link/);
  assert.equal(linkOutcome(null).group, 'not_checked', 'a check without an outcome is not finished');
  const unknown = linkOutcome('teapot');
  assert.equal(unknown.group, 'inconclusive', 'an unknown outcome is neither broken nor reachable');
});

test('outcome groups add the server counts exactly; not checked collects every unfinished or skipped outcome', () => {
  const grouped = groupOutcomeCounts({ confirmed_broken: 2, reachable: 40, unchecked: 3, budget_skipped: 5, out_of_scope: 1, open: 2, teapot: 1 });
  assert.equal(grouped.confirmed_broken, 2);
  assert.equal(grouped.not_checked, 11);
  assert.equal(grouped.inconclusive, 1);
  assert.equal(Object.values(grouped).reduce((a, b) => a + b, 0), 54, 'no count lost or invented');
  assert.equal(groupOutcomeCounts({}).reachable, 0);
});

const LINKING = { id: PAGE, url: 'https://example.test/a?ref=***', http_status: 200, title: 'A', occurrences: 2 };

test('incoming links: bound to project, run and page, validated, invalid ids never sent', async () => {
  const { client, calls } = rpcClient({ ...LIST, items: [LINKING] });
  const result = await getPageInlinks(PROJECT, RUN, PAGE, { cursor: null }, { client });
  assert.deepEqual(result.data?.items, [LINKING]);
  assert.deepEqual(calls[0], { fn: 'audit_page_inlinks', args: { p_project_id: PROJECT, p_run_id: RUN, p_page_id: PAGE, p_cursor: null, p_limit: 25 } });
  assert.equal((await getPageInlinks(PROJECT, RUN, 'nope', {}, { client })).data, null);
  assert.equal((await getPageInlinks(PROJECT, RUN, PAGE, { cursor: 'bad cursor' }, { client })).error?.code, 'INVALID_CURSOR');
  assert.equal(calls.length, 1);
  const bad = rpcClient({ ...LIST, items: [{ ...LINKING, occurrences: -1 }] });
  assert.equal((await getPageInlinks(PROJECT, RUN, PAGE, {}, { client: bad.client })).error?.code, 'INVALID_AUDIT_DATA');
});

test('referring pages of a link target: integer check ids only', async () => {
  const { client, calls } = rpcClient({ ...LIST, items: [LINKING] });
  assert.equal((await getLinkReferrers(PROJECT, RUN, 7, {}, { client })).data?.total, 1);
  assert.equal(calls[0].args.p_check_id, 7);
  for (const id of [0, -1, 1.5, Number.NaN]) assert.equal((await getLinkReferrers(PROJECT, RUN, id, {}, { client })).data, null, String(id));
  assert.equal(calls.length, 1);
});

const PAGE_DETAIL = {
  id: PAGE, url: 'https://example.test/', final_url: null, http_status: 200, fetch_status: 'fetched', fetch_error_code: null,
  failure_attribution: null, title: 'T', meta_description: null, headings: [], internal_link_count: 1, external_link_count: 0, word_count: 10,
  word_count_source: 'main', canonical_url: null, canonical_kind: 'self', indexability: 'indexable', indexability_reasons: [], h1_count: 1,
  lang: 'en', depth: 0, inlinks_internal: 0, signal_status: null, in_sitemap: true, fetched_at: '2026-12-04T10:00:00Z',
  redirect_chain: [{ url: 'https://example.test/old?x=***', status: 301 }],
  hreflang: [{ hreflang: 'de', href: 'https://example.test/de?session=***' }, { hreflang: '***', href: 'https://example.test/x' }],
  hreflang_total: 2, hreflang_invalid: 1, structured_data_types: ['Organization'], structured_data_types_unrecognized: 1,
  truncated_fields: ['headings'], findings: 0, site_findings: 0,
};

test('page detail carries at most 50 masked alternates with their counts, allowlisted types and truncated fields; oversized lists are refused', async () => {
  const ok = await getPage(PROJECT, RUN, PAGE, { client: rpcClient({ status: 'ok', snapshot: 'final', page: PAGE_DETAIL }).client });
  assert.deepEqual(ok.data?.hreflang?.[1], { hreflang: '***', href: 'https://example.test/x' });
  assert.deepEqual(ok.data?.truncated_fields, ['headings']);
  assert.equal(ok.data?.hreflang_invalid, 1);
  assert.equal(ok.data?.structured_data_types_unrecognized, 1);
  const alternate = { hreflang: 'de', href: 'https://example.test/de' };
  for (const tooMany of [{ structured_data_types: Array.from({ length: 51 }, () => 'Thing') }, { hreflang: Array.from({ length: 51 }, () => alternate) },
    { structured_data_types_unrecognized: -1 }]) {
    const refused = await getPage(PROJECT, RUN, PAGE, { client: rpcClient({ status: 'ok', snapshot: 'final', page: { ...PAGE_DETAIL, ...tooMany } }).client });
    assert.equal(refused.error?.code, 'INVALID_AUDIT_DATA', Object.keys(tooMany)[0]);
  }
});

test('overview parses the new distributions and keeps an older summary without coverage readable', async () => {
  const overview = {
    status: 'ok', snapshot: 'final',
    run: { id: RUN, scope: 'site', status: 'succeeded', stage: 'completed', partial: false, pages_total: 3, error_code: null,
      created_at: '2026-12-04T10:00:00Z', started_at: '2026-12-04T10:00:01Z', finished_at: '2026-12-04T10:01:00Z', engine_version: 'v2',
      rule_manifest_source: 'recorded', robots_status: 'found', sitemap_urls_found: 3, sitemap_truncated: false },
    counts: { findings_total: 0, website_findings: 0, limitations: 0, page_findings: 0, site_findings: 0, by_severity: {}, by_category: {}, by_attribution: {} },
    pages: { total: 3, fetched: 3, failed: 0, by_status_class: { '2xx': 3 }, by_indexability: { indexable: 2, non_indexable: 1 },
      by_indexability_reason: { noindex_header: 1 }, by_canonical_kind: { self: 3 }, in_sitemap: 3 },
    link_targets: { total: 0, checked: 0, unchecked: 0, by_outcome: {} },
    summary: { pages_fetched: 3, pages_failed: 0, pages_skipped: 0, page_findings: 0, site_findings_stored: 0, site_findings_omitted: 0,
      site_findings_detected: 0, limitations_total: 0, crawl_limitations: {} },
  };
  const result = await getAuditOverview(PROJECT, RUN, { client: rpcClient(overview).client });
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(result.data?.pages.by_indexability_reason, { noindex_header: 1 });
  assert.deepEqual(result.data?.summary?.crawl_limitations.skipped_by_reason, {});
  assert.deepEqual(result.data?.summary?.site_rule_coverage, {});
  const missing = { ...overview, pages: { total: 3, fetched: 3, failed: 0, by_status_class: {} } };
  assert.equal((await getAuditOverview(PROJECT, RUN, { client: rpcClient(missing).client })).error?.code, 'INVALID_AUDIT_DATA',
    'a response without the distributions is an error, never shown as zero');
});
