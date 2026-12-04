import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getFindingFacets } from '../src/lib/api/auditApi.ts';
import { ruleOptions, sourceCounts, storedCounts } from '../src/features/audit/issueFacets.ts';
import { EMPTY_FILTERS, findingQuery, hasActiveFilters, refinementCount } from '../src/features/audit/model.ts';
import { affectedPagesTitle } from '../src/features/audit/components/FindingDetail.tsx';
import { resetFilters } from '../src/features/audit/components/IssueFilters.tsx';
import { siteOverview } from './fixtures/audit-site-overview.ts';

// M4.7c Issues explorer: the server query for every filter, the facet helpers and the counts shown beside them.

const PROJECT = '11111111-1111-4111-8111-111111111111';
const RUN = '22222222-2222-4222-8222-222222222222';

test('every filter, the evidence level included, goes to the server; lists are sorted for one cache entry', () => {
  const query = findingQuery({
    ...EMPTY_FILTERS, query: '  title ', severities: ['low', 'high'], source: 'limitations', origin: 'site_rule',
    rules: ['metadata.title.missing', 'links.internal.broken'], evidence: ['observed', 'confirmed'],
  });
  assert.deepEqual(query, {
    q: 'title', severity: ['high', 'low'], category: [], attribution: ['provider', 'crawler_policy', 'unknown'], origin: 'site_rule',
    rule: ['links.internal.broken', 'metadata.title.missing'], evidence: ['confirmed', 'observed'],
  });
  assert.deepEqual(findingQuery(EMPTY_FILTERS), { q: undefined, severity: [], category: [], attribution: undefined, origin: undefined, rule: [], evidence: [] });
});

test('the facet request carries the evidence filter and rejects a response without evidence counts', async () => {
  const calls: Record<string, unknown>[] = [];
  const respond = (data: unknown) => ({
    rpc(_fn: string, args: Record<string, unknown>) {
      calls.push(args);
      const result = Promise.resolve({ data, error: null });
      return Object.assign(result, { abortSignal: () => result });
    },
  }) as unknown as SupabaseClient;
  const facets = { status: 'ok', snapshot: 'final', total: 1, by_severity: {}, by_category: {}, by_attribution: {}, by_origin: {}, by_rule: {}, by_evidence_level: { confirmed: 1 } };
  const ok = await getFindingFacets(PROJECT, RUN, findingQuery({ ...EMPTY_FILTERS, evidence: ['confirmed'] }), { client: respond(facets) });
  assert.ok(ok.ok);
  assert.deepEqual(calls[0].p_filters, { evidence: ['confirmed'] }, 'empty lists are not sent');
  const { by_evidence_level: _omitted, ...missing } = facets;
  assert.equal((await getFindingFacets(PROJECT, RUN, {}, { client: respond(missing) })).ok, false);
});

test('source counts come from the attribution facet, which ignores the source filter', () => {
  assert.deepEqual(sourceCounts({ by_attribution: { website: 7, provider: 2, unknown: 1 } }), { website: 7, limitations: 3, all: 10 });
  assert.deepEqual(sourceCounts({ by_attribution: {} }), { website: 0, limitations: 0, all: 0 });
});

test('rule options list rules with findings, keep selected rules at zero, most findings first', () => {
  const options = ruleOptions({ 'metadata.title.missing': 1, 'links.internal.broken': 4, 'content.thin': 0 }, ['headings.h1.missing']);
  assert.deepEqual(options.map((option) => [option.id, option.count]), [['links.internal.broken', 4], ['metadata.title.missing', 1], ['headings.h1.missing', 0]]);
  assert.equal(options.find((option) => option.id === 'content.thin'), undefined, 'a rule with no findings and not selected is not offered');
  assert.equal(ruleOptions({ 'unknown.rule': 2 }, [])[0].name, 'unknown.rule', 'an uncatalogued rule shows its id');
});

test('stored and omitted counts come from the overview, not from a loaded page', () => {
  const overview = siteOverview();
  const stored = storedCounts(overview);
  assert.equal(stored.website, overview.counts.website_findings);
  assert.equal(stored.limitations, overview.counts.limitations);
  assert.equal(stored.omitted, overview.summary?.site_findings_omitted ?? 0);
  assert.deepEqual(storedCounts({ ...overview, summary: null }).detected, null);
});

test('the filters count and reset keep the source switch and sort', () => {
  const filters = { ...EMPTY_FILTERS, source: 'website' as const, origin: 'page_rule' as const, rules: ['a.b'], evidence: ['advisory' as const], sort: 'title' as const };
  assert.equal(refinementCount(filters), 3);
  assert.ok(hasActiveFilters({ ...EMPTY_FILTERS, source: 'website' }));
  assert.deepEqual(resetFilters(filters), { ...EMPTY_FILTERS, source: 'website', sort: 'title' });
});

test('link findings list the pages that contain the link', () => {
  assert.equal(affectedPagesTitle('links.internal.broken', 3), 'Pages linking to it (3)');
  assert.equal(affectedPagesTitle('metadata.title.duplicate', 2), 'Affected pages (2)');
});
