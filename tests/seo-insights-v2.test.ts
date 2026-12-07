// seo-v2 rules: thresholds, change detection, content gaps, internal links, Google indexing and consolidation.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectUrl, urlInProperty } from '../supabase/functions/_shared/seo/google/url-inspection.ts';
import { consolidate } from '../supabase/functions/_shared/seo/insights/action-plan.ts';
import { generateInsights } from '../supabase/functions/_shared/seo/insights/engine.ts';
import { auditInputsSchema, type EngineInputs, searchInputsSchema } from '../supabase/functions/_shared/seo/insights/inputs.ts';
import type { Draft } from '../supabase/functions/_shared/seo/insights/recommendation.ts';
import { declineSignal } from '../supabase/functions/_shared/seo/insights/rules-changes.ts';
import { indexingProblems } from '../supabase/functions/_shared/seo/insights/rules-indexing.ts';
import { insightPeriod } from '../supabase/functions/_shared/seo/insights/refresh.ts';
import { DEFAULT_THRESHOLDS, effectiveThresholds, thresholdOverridesSchema } from '../supabase/functions/_shared/seo/insights/thresholds.ts';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const hash = (n: number) => n.toString(16).padStart(64, '0');
const full = { days_in_range: 28, days_fetched: 28, days_truncated: 0 };

const page = (n: number, overrides: Record<string, unknown> = {}) => ({
  id: uuid(n), url: `https://www.acme.com/p${n}`, url_key_hash: hash(n), http_status: 200, fetch_status: 'fetched',
  title: `Page ${n}`, meta_description: null, indexability: 'indexable', depth: 1, headings: [], ...overrides,
});

type Query = { query: string; clicks: number; impressions: number; position: number | null; prev_clicks: number | null;
  prev_impressions: number | null; prev_position: number | null };

function inputs(options: { queries?: Query[]; lost?: unknown[]; previousCoverage?: typeof full; inspections?: unknown[];
  links?: unknown[]; thresholds?: unknown; pages?: unknown[]; queryPages?: unknown[] } = {}): EngineInputs {
  return {
    projectDomain: 'www.acme.com', projectName: 'Acme', savedKeywords: [],
    business: { industry: 'Web agency', productsServices: ['web design', 'logo branding'], targetLocations: [], targetAudience: 'small business' },
    period: insightPeriod('2026-12-02'),
    thresholdOverrides: options.thresholds,
    audit: auditInputsSchema.parse({
      run: { id: uuid(900), scope: 'site', finished_at: null },
      pages: [
        page(1, { title: 'Web Design Agency', headings: [{ level: 1, text: 'Web design', landmark: 'main' }] }),
        page(2, { title: 'Blog', headings: [{ level: 1, text: 'Notes', landmark: 'main' },
          { level: 2, text: 'Logo branding tips', landmark: 'main' }, { level: 2, text: 'Shop hours', landmark: 'footer' }] }),
        page(3, { title: 'Responsive web design examples', headings: [{ level: 1, text: 'Responsive design examples', landmark: 'main' }] }),
        page(4, { title: 'Web design costs explained', headings: [{ level: 1, text: 'Design costs', landmark: 'main' }] }),
        page(5, { title: 'Hidden page', indexability: 'non_indexable' }),
        ...(options.pages ?? []),
      ],
      links: options.links ?? [{ from: uuid(4), to: uuid(1), anchor: 'agency', landmark: 'main' }],
      inspections: options.inspections ?? [],
    }),
    search: searchInputsSchema.parse({
      current: { start: '2026-11-05', end: '2026-12-02', days_in_range: 28, days_fetched: 28, clicks: 100, impressions: 5000 },
      previous: { start: '2026-10-08', end: '2026-11-04', days_in_range: 28, days_fetched: 28, clicks: 100, impressions: 5000 },
      coverage: { query: full, query_previous: options.previousCoverage ?? full, page: full, page_previous: full, query_page: full,
        query_page_previous: full },
      queries: options.queries ?? [],
      queries_lost: options.lost ?? [],
      pages: [{ page: 'https://www.acme.com/p1', page_key_hash: hash(1), clicks: 20, impressions: 900, position: 8, prev_clicks: 22,
        prev_impressions: 880, prev_position: 8 }],
      query_pages: options.queryPages ?? [{ query: 'web design agency', page: 'https://www.acme.com/p1', page_key_hash: hash(1),
        clicks: 20, impressions: 900, position: 8 }],
    }),
  };
}

const q = (query: string, now: [number, number, number | null], before: [number, number, number | null] | null): Query => ({
  query, clicks: now[0], impressions: now[1], position: now[2], prev_clicks: before?.[0] ?? null, prev_impressions: before?.[1] ?? null,
  prev_position: before?.[2] ?? null });

test('thresholds: strict, bounded overrides; invalid stored overrides fall back to the defaults as a whole', () => {
  assert.deepEqual(effectiveThresholds(undefined), DEFAULT_THRESHOLDS);
  assert.equal(effectiveThresholds({ min_query_impressions: 40 }).min_query_impressions, 40);
  assert.deepEqual(effectiveThresholds({ min_query_impressions: 40, bogus: 1 }), DEFAULT_THRESHOLDS);
  assert.ok(!thresholdOverridesSchema.safeParse({ min_query_impressions: 10.5 }).success, 'counts are whole numbers');
  assert.ok(!thresholdOverridesSchema.safeParse({ striking_max_position: 10 }).success, 'striking distance starts after page one');
  assert.ok(thresholdOverridesSchema.safeParse({ striking_max_position: 15.5, change_drop_ratio: 0.5 }).success);
});

test('thresholds: overrides change what fires and are stored with the generation and in the evidence', async () => {
  const queries = [q('web design agency', [20, 900, 8], [22, 880, 8]), q('seo audit checklist', [1, 60, 14], [1, 55, 14])];
  const near = (payload: Awaited<ReturnType<typeof generateInsights>>) => payload.recommendations.filter((item) => item.type === 'near_first_page');
  const defaults = await generateInsights(inputs({ queries }));
  assert.deepEqual(near(defaults).map((item) => item.subject_query), ['seo audit checklist'], '60 impressions meets the default of 50');
  assert.equal(near(defaults)[0].evidence.threshold_min_impressions, 50);
  const strict = await generateInsights(inputs({ queries, thresholds: { striking_min_impressions: 100 } }));
  assert.equal(near(strict).length, 0);
  assert.equal(strict.thresholds.striking_min_impressions, 100);
  const narrow = await generateInsights(inputs({ queries, thresholds: { striking_max_position: 12 } }));
  assert.equal(near(narrow).length, 0, 'position 14 is outside a striking distance of 12');
});

test('changes: emerging and declining queries, including queries no longer shown', async () => {
  const payload = await generateInsights(inputs({
    queries: [
      q('web design agency', [20, 900, 8], [22, 880, 8]),
      q('wordpress web design', [2, 80, 9], null),
      q('acme web design', [5, 90, 1], null),
      q('web design pricing', [5, 400, 12], [40, 420, 6]),
      q('website redesign', [4, 150, 5], [30, 400, 5]),
    ],
    lost: [{ query: 'web design course', prev_clicks: 25, prev_impressions: 300, prev_position: 7 }],
  }));
  const by = (type: string) => payload.recommendations.filter((item) => item.type === type);
  assert.deepEqual(by('emerging_query').map((item) => item.subject_query), ['wordpress web design'], 'brand queries are skipped');
  const declining = new Map(by('declining_query').map((item) => [item.subject_query, item.evidence.signal]));
  assert.equal(declining.get('web design pricing'), 'position');
  assert.equal(declining.get('website redesign'), 'impressions');
  assert.equal(declining.get('web design course'), 'not_shown');
  assert.ok(!declining.has('web design agency'), 'a small dip below the ratio is not a decline');
  for (const item of [...by('emerging_query'), ...by('declining_query')]) {
    assert.ok(item.compare_start && item.compare_end, 'change items carry both periods');
  }
});

test('changes: nothing is compared when a day of the previous period is missing or truncated', async () => {
  const queries = [q('wordpress web design', [2, 80, 9], null), q('web design pricing', [5, 400, 12], [40, 420, 6])];
  for (const previousCoverage of [{ ...full, days_fetched: 27 }, { ...full, days_truncated: 1 }]) {
    const payload = await generateInsights(inputs({ queries, previousCoverage }));
    assert.ok(!payload.recommendations.some((item) => item.type === 'emerging_query' || item.type === 'declining_query'));
  }
});

test('changes: the decline signal checks not shown, position, impressions, then CTR', () => {
  assert.equal(declineSignal({ clicks: 0, impressions: 0, position: null }, { clicks: 30, impressions: 300, position: 5 }).signal, 'not_shown');
  assert.equal(declineSignal({ clicks: 5, impressions: 300, position: 9 }, { clicks: 30, impressions: 300, position: 5 }).signal, 'position');
  assert.equal(declineSignal({ clicks: 5, impressions: 100, position: 5 }, { clicks: 30, impressions: 300, position: 5 }).signal, 'impressions');
  const ctr = declineSignal({ clicks: 5, impressions: 300, position: 5 }, { clicks: 30, impressions: 300, position: 5 });
  assert.equal(ctr.signal, 'ctr');
  assert.ok(!/because|caused/i.test(ctr.text), 'a signal is stated, never a cause');
});

test('content gap: observed demand separate from the inferred gap; expand when only subheadings cover it', async () => {
  const payload = await generateInsights(inputs({ queries: [
    q('logo branding', [3, 200, 9], [3, 190, 9]),
    q('ecommerce seo', [1, 150, 18], [1, 140, 18]),
    q('web design agency', [20, 900, 8], [22, 880, 8]),
    q('shop hours', [0, 300, 4], [0, 300, 4]),
  ] }));
  const gaps = new Map(payload.recommendations.filter((item) => item.type === 'content_gap').map((item) => [item.subject_query, item]));
  const logo = gaps.get('logo branding');
  assert.equal(logo?.evidence.coverage, 'subheading_only');
  assert.equal(logo?.effort, 'medium');
  assert.equal(logo?.audit_page_id, uuid(2));
  assert.equal(logo?.subject_topic, 'logo branding', 'matched to a listed offering');
  const seo = gaps.get('ecommerce seo');
  assert.equal(seo?.evidence.coverage, 'none');
  assert.equal(seo?.effort, 'high');
  assert.match(seo?.explanation ?? '', /^Observed demand: .*Inferred gap: /);
  assert.equal(seo?.evidence.demand_basis, 'Search Console impressions (observed)');
  assert.ok(!gaps.has('web design agency'), 'covered by a title and H1');
  assert.ok(gaps.has('shop hours') === false || gaps.get('shop hours')?.evidence.coverage === 'none', 'footer headings never count as coverage');
  for (const item of gaps.values()) {
    assert.ok(!/volume|difficulty|traffic will/i.test(`${item.title} ${item.explanation} ${item.next_action}`));
  }
});

test('internal links: stored links only, explained by shared words, never from pages already linking or non-indexable', async () => {
  const payload = await generateInsights(inputs({ queries: [q('web design agency', [20, 900, 8], [22, 880, 8])] }));
  const links = payload.recommendations.filter((item) => item.type === 'internal_link');
  assert.equal(links.length, 1);
  const sources = links[0].evidence.suggested_sources as { page: string; shared_terms: string[] }[];
  assert.deepEqual(sources.map((item) => item.page), ['https://www.acme.com/p3'], 'p4 already links; p5 is not indexable');
  assert.deepEqual(sources[0].shared_terms, ['design', 'web']);
  assert.equal(links[0].evidence.inlinks_from_audited_pages, 1);
  assert.ok(links[0].sources.includes('site_links'));

  const top = await generateInsights(inputs({ queries: [q('web design agency', [20, 900, 2], [22, 880, 2])],
    queryPages: [{ query: 'web design agency', page: 'https://www.acme.com/p1', page_key_hash: hash(1), clicks: 20, impressions: 900, position: 2 }] }));
  assert.equal(top.recommendations.filter((item) => item.type === 'internal_link').length, 1,
    'the target is chosen by the page position (8), not the query');
  const unlinked = await generateInsights(inputs({ queries: [q('web design agency', [20, 900, 8], [22, 880, 8])], links: [] }));
  const all = unlinked.recommendations.find((item) => item.type === 'internal_link')?.evidence.suggested_sources as { page: string }[];
  assert.deepEqual(all.map((item) => item.page), ['https://www.acme.com/p3', 'https://www.acme.com/p4']);
});

const inspection = (overrides: Record<string, unknown> = {}) => ({
  page_key: hash(1), verdict: 'PASS', coverage_state: 'Submitted and indexed', indexing_state: 'INDEXING_ALLOWED',
  robots_txt_state: 'ALLOWED', page_fetch_state: 'SUCCESSFUL', last_crawl_time: '2026-11-30T10:00:00Z', canonical_match: true,
  inspected_at: '2026-12-02T10:00:00Z', ...overrides,
});

test('indexing: Google report and Asimply audit are kept apart; only conflicts become recommendations', async () => {
  const parsed = (value: Record<string, unknown>) => auditInputsSchema.parse({ run: null, pages: [], inspections: [inspection(value)] }).inspections[0];
  assert.deepEqual(indexingProblems(parsed({}), 'indexable', null), []);
  assert.equal(indexingProblems(parsed({ verdict: 'NEUTRAL', coverage_state: 'Excluded by noindex tag' }), 'indexable', null).length, 1);
  assert.equal(indexingProblems(parsed({ verdict: 'NEUTRAL' }), null, null).length, 0, 'no audit and no demand: nothing to compare');
  assert.match(indexingProblems(parsed({}), 'non_indexable', null)[0], /Google reports the page as indexed, while Asimply/);
  assert.equal(indexingProblems(parsed({ canonical_match: false }), 'indexable', null).length, 1);

  const payload = await generateInsights(inputs({ queries: [q('web design agency', [20, 900, 8], [22, 880, 8])],
    inspections: [inspection({ verdict: 'FAIL', coverage_state: 'Crawled - currently not indexed' }), inspection({ page_key: hash(3) })] }));
  const conflicts = payload.recommendations.filter((item) => item.type === 'indexing_conflict');
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].priority, 'medium', 'a page with impressions is at least medium');
  assert.deepEqual(conflicts[0].sources, ['url_inspection', 'website_audit', 'search_console']);
  assert.equal(conflicts[0].evidence.google_verdict, 'FAIL');
  assert.equal(conflicts[0].evidence.asimply_indexability, 'indexable');
});

test('action plan: every item has effort and validation; overlaps are merged and listed, not hidden', async () => {
  const payload = await generateInsights(inputs({ queries: [q('logo branding', [3, 200, 9], null), q('ecommerce seo', [1, 150, 18], null)] }));
  for (const item of payload.recommendations) {
    assert.ok(['low', 'medium', 'high'].includes(item.effort), item.type);
    assert.ok(item.validation.length > 10, item.type);
    assert.ok(!/(traffic|revenue|sales) (will|increase)/i.test(`${item.validation} ${item.next_action}`), item.type);
  }
  assert.ok(!payload.recommendations.some((item) => item.type === 'emerging_query' && item.subject_query === 'logo branding'));
  const gap = payload.recommendations.find((item) => item.type === 'content_gap' && item.subject_query === 'logo branding');
  assert.ok(gap?.related.some((item) => item.type === 'emerging_query' && item.relation === 'merged'));

  const draft = (type: Draft['type'], query: string) => ({ type, subject_query: query, title: `${type} ${query}` }) as Draft;
  const kept = consolidate([draft('metadata_alignment', 'a b'), draft('content_gap', 'a b'), draft('metadata_alignment', 'c d')]);
  assert.deepEqual(kept.map((item) => `${item.type}:${item.subject_query}`), ['content_gap:a b', 'metadata_alignment:c d']);
});

test('url inspection: property membership and a validated, reduced Google response', async () => {
  assert.ok(urlInProperty('https://blog.acme.com/x', 'sc-domain:acme.com'));
  assert.ok(!urlInProperty('https://acme.com.evil.org/x', 'sc-domain:acme.com'));
  assert.ok(urlInProperty('https://mafazstudios.netlify.app/work', 'https://mafazstudios.netlify.app/'));
  assert.ok(!urlInProperty('http://mafazstudios.netlify.app/work', 'https://mafazstudios.netlify.app/'));
  assert.ok(!urlInProperty('javascript:alert(1)', 'sc-domain:acme.com'));

  const requests: { url: string; body: string }[] = [];
  const respond = (body: unknown) => ({
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), body: String(init?.body) });
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    },
    sleep: async () => undefined,
  });
  const result = await inspectUrl(respond({ inspectionResult: { inspectionResultLink: 'https://search.google.com/x', indexStatusResult: {
    verdict: 'PASS', coverageState: 'Submitted and indexed', robotsTxtState: 'ALLOWED', indexingState: 'INDEXING_ALLOWED',
    pageFetchState: 'SUCCESSFUL', crawledAs: 'MOBILE', lastCrawlTime: '2026-11-30T10:00:00Z', googleCanonical: 'https://acme.com/a/',
    userCanonical: 'https://acme.com/a', referringUrls: ['https://elsewhere.org/'], sitemap: ['https://acme.com/sitemap.xml'] } } }),
  'https://inspect.test', 'token', 'sc-domain:acme.com', 'https://acme.com/a');
  assert.deepEqual(JSON.parse(requests[0].body), { inspectionUrl: 'https://acme.com/a', siteUrl: 'sc-domain:acme.com' });
  assert.equal(result.canonical_match, true, 'trailing slashes do not make canonicals differ');
  assert.ok(!JSON.stringify(result).includes('elsewhere.org') && !JSON.stringify(result).includes('sitemap'), 'only the index status is kept');
  await assert.rejects(inspectUrl(respond({ unexpected: true }), 'https://inspect.test', 't', 's', 'https://acme.com/a'),
    (error: { code?: string }) => error.code === 'GOOGLE_INVALID_RESPONSE');
  const missing = await inspectUrl(respond({ inspectionResult: {} }), 'https://inspect.test', 't', 's', 'https://acme.com/a');
  assert.equal(missing.verdict, null);
  assert.equal(missing.canonical_match, null);
});
