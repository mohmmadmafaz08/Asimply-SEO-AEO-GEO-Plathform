import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractCandidates } from '../supabase/functions/_shared/seo/insights/candidates.ts';
import { generateInsights } from '../supabase/functions/_shared/seo/insights/engine.ts';
import { auditInputsSchema, type EngineInputs, searchInputsSchema } from '../supabase/functions/_shared/seo/insights/inputs.ts';
import { classifyIntent } from '../supabase/functions/_shared/seo/insights/intent.ts';
import { insightPeriod, refreshInsights, type InsightsStore } from '../supabase/functions/_shared/seo/insights/refresh.ts';
import { brandFromDomain, stem } from '../supabase/functions/_shared/seo/insights/text.ts';

const CONTEXT = { brandTerms: ['acme'], offeringTerms: ['web design', 'seo audit'], locations: ['london'] };
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const hash = (n: number) => n.toString(16).padStart(64, '0');
const coverage = (fetched = 28) => ({ days_in_range: 28, days_fetched: fetched, days_truncated: 0 });

test('text: light stemming and brand hints', () => {
  assert.equal(stem('services'), 'service');
  assert.equal(stem('companies'), 'company');
  assert.equal(stem('glass'), 'glass');
  assert.equal(brandFromDomain('www.acme-tools.co.uk'), 'acme tools');
  assert.equal(brandFromDomain('acme.com'), 'acme');
});

test('intent: transparent signals, mixed and unknown, no confidence numbers', () => {
  const how = classifyIntent('how to choose a web design agency', CONTEXT);
  assert.equal(how.intent, 'informational');
  assert.ok(how.signals.some((signal) => signal.kind === 'question' && signal.value === 'how'));
  assert.equal(classifyIntent('web design pricing', CONTEXT).intent, 'transactional');
  assert.equal(classifyIntent('best web design agencies', CONTEXT).intent, 'commercial');
  assert.equal(classifyIntent('acme login', CONTEXT).intent, 'navigational');
  assert.equal(classifyIntent('web design london', CONTEXT).intent, 'transactional');
  assert.equal(classifyIntent('best web design price', CONTEXT).intent, 'mixed');
  assert.equal(classifyIntent('blue widgets', CONTEXT).intent, 'unknown');
  const hinted = classifyIntent('blue widgets', CONTEXT, '/blog/blue-widgets');
  assert.equal(hinted.intent, 'informational');
  assert.equal(hinted.signals[0].kind, 'landing_page');
  assert.equal(classifyIntent('', CONTEXT).intent, 'unknown');
  assert.ok(!JSON.stringify(how).includes('confidence'));
});

const page = (n: number, overrides: Record<string, unknown> = {}) => ({
  id: uuid(n), url: `https://www.acme.com/p${n}`, url_key_hash: hash(n), http_status: 200, fetch_status: 'fetched',
  title: `Page ${n} | Acme`, meta_description: null, indexability: 'indexable', depth: 1, headings: [], ...overrides,
});

test('candidates: from titles, descriptions and headings, never from navigation; labelled by relevance', () => {
  const audit = auditInputsSchema.parse({ run: { id: uuid(900), scope: 'site', finished_at: null }, pages: [
    page(1, { title: 'Web Design Services | Acme', headings: [{ level: 1, text: 'Web design for small business', landmark: 'main' },
      { level: 2, text: 'Footer links here', landmark: 'footer' }] }),
    page(2, { title: 'Responsive layouts — Acme', meta_description: 'Responsive layouts for every device.' }),
    page(3, { title: 'Responsive layouts guide', http_status: 404 }),
  ] });
  const candidates = extractCandidates(audit.pages, { industry: 'Agency', productsServices: ['web design'], targetLocations: [],
    targetAudience: 'x' }, ['acme']);
  const phrases = candidates.map((candidate) => candidate.phrase);
  assert.ok(phrases.includes('web design'));
  assert.equal(candidates.find((candidate) => candidate.phrase === 'web design')?.relevance, 'business_match');
  assert.equal(candidates.find((candidate) => candidate.phrase === 'web design')?.occurrences.h1, 1);
  assert.ok(!phrases.some((phrase) => phrase.includes('footer')), 'navigation and footer headings are skipped');
  assert.ok(!phrases.includes('acme'), 'brand-only title segments are skipped');
  assert.equal(candidates.find((candidate) => candidate.phrase === 'responsive layouts')?.page_count, 1, 'error pages are ignored');
});

test('inputs: malformed headings are skipped, not fatal', () => {
  const audit = auditInputsSchema.parse({ run: null, pages: [page(1, { headings: [{ level: 1, text: 'Ok', landmark: null }, { level: 'x' }] })] });
  assert.deepEqual(audit.pages[0].headings, [{ level: 1, text: 'Ok', landmark: 'none' }]);
  assert.ok(!searchInputsSchema.safeParse({}).success);
});

function inputs(): EngineInputs {
  const queries = [
    // low CTR: 1,000 impressions at position 2 with a 0.5% CTR while peers in 1–3 have 10%.
    { query: 'web design agency', clicks: 5, impressions: 1000, position: 2 },
    ...[1, 2, 3, 4, 5].map((n) => ({ query: `peer query ${n}`, clicks: 10, impressions: 100, position: 2 })),
    // near the first page.
    { query: 'seo audit checklist', clicks: 1, impressions: 300, position: 14 },
    // brand queries never get near-first-page or alignment recommendations.
    { query: 'acme reviews', clicks: 0, impressions: 300, position: 15 },
    // metadata alignment: landing page title and H1 mention none of these words.
    { query: 'logo branding', clicks: 3, impressions: 200, position: 6 },
    // intent mismatch: informational wording, pricing landing page.
    { query: 'how to plan a website', clicks: 2, impressions: 150, position: 9 },
  ].map((row) => ({ ...row, prev_clicks: null, prev_impressions: null, prev_position: null }));
  return {
    projectDomain: 'www.acme.com', projectName: 'Acme', savedKeywords: ['web design london'],
    business: { industry: 'Web agency', productsServices: ['web design', 'logo branding', 'mobile apps'], targetLocations: ['london'],
      targetAudience: 'small business' },
    period: insightPeriod('2026-12-02'),
    audit: auditInputsSchema.parse({ run: { id: uuid(900), scope: 'site', finished_at: null }, pages: [
      page(1, { title: 'Web Design Agency | Acme', headings: [{ level: 1, text: 'Web design', landmark: 'main' }] }),
      page(2, { title: 'Our work', headings: [{ level: 1, text: 'Portfolio', landmark: 'main' }] }),
      page(3, { url: 'https://www.acme.com/pricing', title: 'Pricing', indexability: 'non_indexable' }),
      page(4, { title: '' }),
    ], findings: [
      { id: uuid(501), page_id: uuid(4), rule_id: 'metadata.title.missing', category: 'metadata', severity: 'high', title: 'Title missing' },
      { id: uuid(502), page_id: uuid(1), rule_id: 'canonical.points_elsewhere', category: 'availability', severity: 'high',
        title: 'Canonical points elsewhere' },
    ] }),
    search: searchInputsSchema.parse({
      current: { start: '2026-11-05', end: '2026-12-02', days_in_range: 28, days_fetched: 28, clicks: 100, impressions: 5000 },
      previous: { start: '2026-10-08', end: '2026-11-04', days_in_range: 28, days_fetched: 28, clicks: 200, impressions: 5000 },
      coverage: { query: coverage(), query_previous: coverage(), page: coverage(), page_previous: coverage(), query_page: coverage() },
      queries,
      pages: [
        { page: 'https://www.acme.com/p1', page_key_hash: hash(1), clicks: 30, impressions: 2000, position: 3, prev_clicks: 100,
          prev_impressions: 2100, prev_position: 2.5 },
        { page: 'https://www.acme.com/p2', page_key_hash: hash(2), clicks: 10, impressions: 400, position: 7, prev_clicks: 12,
          prev_impressions: 380, prev_position: 7 },
      ],
      query_pages: [
        { query: 'web design agency', page: 'https://www.acme.com/p1', page_key_hash: hash(1), clicks: 3, impressions: 600, position: 2 },
        { query: 'web design agency', page: 'https://www.acme.com/p2', page_key_hash: hash(2), clicks: 2, impressions: 400, position: 3 },
        { query: 'logo branding', page: 'https://www.acme.com/p2', page_key_hash: hash(2), clicks: 3, impressions: 200, position: 6 },
        { query: 'how to plan a website', page: 'https://www.acme.com/pricing', page_key_hash: hash(3), clicks: 2, impressions: 150,
          position: 9 },
      ],
    }),
  };
}

test('engine: each rule fires on its evidence with the documented thresholds', async () => {
  const payload = await generateInsights(inputs());
  const by = (type: string) => payload.recommendations.filter((item) => item.type === type);
  assert.deepEqual(by('low_ctr').map((item) => item.subject_query), ['web design agency']);
  assert.equal(by('low_ctr')[0].priority, 'high');
  assert.deepEqual(by('near_first_page').map((item) => item.subject_query), ['seo audit checklist']);
  // seo-v2: no audited page covers "logo branding", so the alignment item is merged into the content gap.
  assert.deepEqual(by('metadata_alignment').map((item) => item.subject_query), []);
  const logo = by('content_gap').find((item) => item.subject_query === 'logo branding');
  assert.ok(logo?.related.some((item) => item.type === 'metadata_alignment' && item.relation === 'merged'));
  assert.ok(logo?.related.some((item) => item.type === 'topic_coverage' && item.relation === 'merged'));
  assert.deepEqual(by('intent_mismatch').map((item) => item.subject_query), ['how to plan a website']);
  assert.deepEqual(by('possible_overlap').map((item) => item.subject_query), ['web design agency']);
  assert.deepEqual(by('declining_performance').map((item) => item.subject_page), ['https://www.acme.com/p1']);
  assert.deepEqual(by('weak_metadata').map((item) => item.audit_page_id), [uuid(4)]);
  assert.equal(by('weak_metadata')[0].priority, 'low', 'no search demand matched to that page');
  assert.deepEqual(by('technical_issue_with_demand').map((item) => item.audit_page_id), [uuid(1)]);
  assert.deepEqual(by('topic_coverage').map((item) => item.subject_topic), ['mobile apps']);
  assert.equal(by('topic_coverage')[0].priority, 'low', 'not searched for in the period');
  assert.equal(by('emerging_query').length, 0, 'every new query here is already covered by a more specific item');
  assert.equal(payload.search_console_included, true);
  assert.deepEqual(payload.period, { start: '2026-11-05', end: '2026-12-02', compare_start: '2026-10-08', compare_end: '2026-11-04' });
});

test('engine: every recommendation carries evidence, sources, limitations and URL-free text', async () => {
  const payload = await generateInsights(inputs());
  for (const item of payload.recommendations) {
    assert.match(item.fingerprint, /^[0-9a-f]{64}$/);
    assert.ok(item.sources.length > 0 && item.limitations.length > 0 && item.next_action && item.priority_basis, item.type);
    assert.ok(Object.keys(item.evidence).length > 0, item.type);
    for (const text of [item.title, item.explanation, item.next_action]) assert.ok(!/https?:\/\//.test(text), `${item.type}: ${text}`);
    assert.ok(!/(guarantee|will rank|#1)/i.test(`${item.title} ${item.explanation} ${item.next_action}`), item.type);
    if (item.sources.includes('search_console')) assert.ok(item.period_start && item.period_end, item.type);
    if (item.type === 'declining_performance') assert.ok(item.compare_start && item.compare_end);
  }
});

test('engine: deterministic output and stable ids across generations', async () => {
  const first = await generateInsights(inputs());
  const second = await generateInsights(inputs());
  assert.deepEqual(second, first);
  const changed = inputs();
  changed.search!.queries[0].impressions = 1200;
  const third = await generateInsights(changed);
  const id = (payload: typeof first) => payload.recommendations.find((item) => item.type === 'low_ctr')?.fingerprint;
  assert.equal(id(third), id(first), 'the same issue on the same subject keeps its id when the numbers move');
});

test('engine: declining needs complete coverage of both periods; no Search Console means audit-only insights', async () => {
  const partial = inputs();
  partial.search!.coverage.page_previous = coverage(20);
  assert.equal((await generateInsights(partial)).recommendations.filter((item) => item.type === 'declining_performance').length, 0);
  const auditOnly = await generateInsights({ ...inputs(), search: null, period: null });
  assert.equal(auditOnly.search_console_included, false);
  assert.equal(auditOnly.period, null);
  assert.ok(auditOnly.recommendations.every((item) => !item.sources.includes('search_console') && item.period_start === null));
  assert.ok(auditOnly.recommendations.some((item) => item.type === 'weak_metadata'));
  assert.ok(auditOnly.recommendations.every((item) => item.type !== 'technical_issue_with_demand'));
});

test('refresh: 28-day period ending at the last final day; stored once; invalid inputs refused', async () => {
  assert.deepEqual(insightPeriod('2026-12-02'), { start: '2026-11-05', end: '2026-12-02', compareStart: '2026-10-08', compareEnd: '2026-11-04' });
  const base = inputs();
  const stored: unknown[] = [];
  const store: InsightsStore = {
    loadProject: async () => ({ domain: base.projectDomain, name: base.projectName }),
    loadBusiness: async () => base.business,
    lastFinalWebDate: async () => '2026-12-02',
    auditInputs: async () => base.audit,
    searchInputs: async (_id, period) => { assert.equal(period.end, '2026-12-02'); return base.search; },
    savedKeywords: async () => base.savedKeywords,
    thresholdOverrides: async () => ({}),
    store: async (_id, payload) => { stored.push(payload); },
  };
  const summary = await refreshInsights(store, 'project-1');
  assert.equal(stored.length, 1);
  assert.equal(summary.searchConsoleIncluded, true);
  await assert.rejects(refreshInsights({ ...store, searchInputs: async () => ({ bad: true }) }, 'project-1'),
    (error: { code?: string }) => error.code === 'INVALID_INPUTS');
  await assert.rejects(refreshInsights({ ...store, loadProject: async () => null }, 'p'), (error: { code?: string }) => error.code === 'PROJECT_NOT_FOUND');
});
