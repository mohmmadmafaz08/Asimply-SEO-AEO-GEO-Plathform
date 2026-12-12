import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractCandidates } from '../supabase/functions/_shared/seo/insights/candidates.ts';
import { generateInsights } from '../supabase/functions/_shared/seo/insights/engine.ts';
import { auditInputsSchema, type EngineInputs, searchInputsSchema } from '../supabase/functions/_shared/seo/insights/inputs.ts';
import { insightPeriod } from '../supabase/functions/_shared/seo/insights/refresh.ts';

// A new website: every day was collected, Google reported no impressions and does not know the homepage yet.

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const hash = (n: number) => n.toString(16).padStart(64, '0');
const coverage = { days_in_range: 28, days_fetched: 28, days_truncated: 0 };
const page = (n: number, path: string, title: string, description: string, h1: string, depth = 1) => ({
  id: uuid(n), url: `https://studio.example${path}`, url_key_hash: hash(n), http_status: 200, fetch_status: 'fetched', title,
  meta_description: description, indexability: 'indexable', depth, headings: [{ level: 1, text: h1, landmark: 'main' }],
});
const inspection = (n: number, overrides: Record<string, unknown> = {}) => ({
  page_key: hash(n), verdict: 'NEUTRAL', coverage_state: 'URL is unknown to Google', indexing_state: null, robots_txt_state: null,
  page_fetch_state: null, last_crawl_time: null, canonical_match: null, inspected_at: '2026-12-11T10:13:22Z', ...overrides,
});

function inputs(inspections: unknown[], impressions = 0, overrides: Partial<EngineInputs> = {}): EngineInputs {
  const totals = { days_in_range: 28, days_fetched: 28, clicks: 0, impressions };
  return {
    projectDomain: 'studio.example', projectName: 'studio', savedKeywords: [],
    business: { industry: 'Software services', productsServices: ['Mobile App Development', 'Web Development', 'AI Solutions'],
      targetLocations: ['Bengaluru', 'India'], targetAudience: 'Startup founders, small and medium businesses' },
    period: insightPeriod('2026-12-10'),
    audit: auditInputsSchema.parse({ run: { id: uuid(900), scope: 'site', finished_at: null }, inspections, pages: [
      page(1, '/', 'studio — App & Web Development Studio', 'studio designs and builds apps and websites.', 'Three things done really well', 0),
      page(2, '/services', 'Services — studio', 'App development, web development and digital products by studio.', 'Services'),
      page(3, '/work', 'Work — studio', 'Selected apps and digital products built by studio.', 'Things we’ve made'),
    ] }),
    search: searchInputsSchema.parse({ current: { start: '2026-11-13', end: '2026-12-10', ...totals }, previous: null,
      coverage: { query: coverage, query_previous: null, page: coverage, page_previous: null, query_page: coverage },
      queries: [], pages: [], query_pages: [] }),
    ...overrides,
  };
}

test('a homepage Google does not know is the first recommendation, with a step that fits the cause', async () => {
  const payload = await generateInsights(inputs([inspection(2), inspection(1)]));
  const [first] = payload.recommendations;
  assert.equal(payload.engine_version, 'seo-v3');
  assert.equal(first.type, 'indexing_conflict');
  assert.equal(first.priority, 'high');
  assert.equal(first.title, 'Google has not indexed the homepage');
  assert.equal(first.subject_page, 'https://studio.example/');
  assert.match(first.explanation, /URL is unknown to Google/);
  assert.match(first.explanation, /nothing on the page that blocks indexing/);
  assert.match(first.next_action, /Request indexing/);
  assert.match(first.next_action, /sitemap/);
  assert.doesNotMatch(first.next_action, /robots/, 'the audit found no block, so the advice does not send people looking for one');
  const other = payload.recommendations.find((item) => item.subject_page_key_hash === hash(2) && item.type === 'indexing_conflict');
  assert.equal(other?.priority, 'medium');
});

test('a page Google crawled but did not index gets different advice; a blocked page keeps the conflict wording', async () => {
  const crawled = await generateInsights(inputs([inspection(1, { coverage_state: 'Crawled - currently not indexed' })]));
  const item = crawled.recommendations.find((entry) => entry.type === 'indexing_conflict');
  assert.match(item?.explanation ?? '', /Google knows this address/);
  assert.doesNotMatch(item?.next_action ?? '', /sitemap/);
  const conflict = await generateInsights(inputs([inspection(1, { verdict: 'PASS', canonical_match: false })]));
  assert.match(conflict.recommendations.find((entry) => entry.type === 'indexing_conflict')?.title ?? '', /canonical/);
});

test('missing offerings name the closest page and the missing words, and matter more while nothing is shown', async () => {
  const unseen = (await generateInsights(inputs([]))).recommendations.filter((item) => item.type === 'topic_coverage');
  const mobile = unseen.find((item) => item.subject_topic === 'Mobile App Development');
  assert.equal(mobile?.priority, 'medium');
  assert.equal(mobile?.subject_page, 'https://studio.example/', 'the page that already names app development in its title');
  assert.match(mobile?.explanation ?? '', /“mobile”/);
  const ai = unseen.find((item) => item.subject_topic === 'AI Solutions');
  assert.equal(ai?.subject_page, null);
  assert.match(ai?.next_action ?? '', /page/i);
  const seen = (await generateInsights(inputs([], 400))).recommendations.find((item) => item.subject_topic === 'AI Solutions');
  assert.equal(seen?.priority, 'low', 'a site that is already shown keeps the seo-v2 priority');
});

test('keyword ideas come from the business context, with coverage and a target page, and no demand numbers', async () => {
  const payload = await generateInsights(inputs([]));
  const idea = (phrase: string) => payload.keyword_ideas.find((item) => item.phrase === phrase);
  assert.deepEqual([idea('web development')?.coverage, idea('web development')?.target_page_id], ['covered', uuid(1)]);
  assert.deepEqual([idea('mobile app development')?.coverage, idea('mobile app development')?.missing_terms], ['partial', ['mobile']]);
  assert.deepEqual([idea('ai solutions')?.coverage, idea('ai solutions')?.target_page_id], ['none', null]);
  assert.deepEqual([idea('web development in bengaluru')?.kind, idea('web development in bengaluru')?.missing_terms], ['service_location', ['bengaluru']]);
  assert.equal(idea('web development for startup founders')?.kind, 'service_audience');
  assert.equal(idea('web development in bengaluru')?.cluster, 'Web Development');
  assert.equal(payload.intents.find((item) => item.keyword === 'web development in bengaluru')?.intent, 'transactional');
  assert.doesNotMatch(JSON.stringify(payload.keyword_ideas), /volume|difficulty|cpc|rank|impressions/i);
  assert.deepEqual((await generateInsights(inputs([], 0, { business: null }))).keyword_ideas, []);
  assert.equal(new Set(payload.keyword_ideas.map((item) => item.phrase)).size, payload.keyword_ideas.length);
});

test('site phrases (content-v2) leave out slogans, joined words and single words', () => {
  const { audit, business } = inputs([]);
  const phrases = extractCandidates(audit.pages, business, ['studio']).map((item) => item.phrase);
  assert.ok(phrases.includes('web development') && phrases.includes('app development') && phrases.includes('digital products'));
  for (const noise of ['three things', 'done really', 'really well', 'app web', 'designs and builds', 'development and digital', 'apps', 'development']) {
    assert.ok(!phrases.includes(noise), noise);
  }
});
