// Synthetic SEO Intelligence responses for browser tests, in the shapes the public.seo_* RPCs and the search-console
// Edge Function return. Values are generated from fixed formulas (no real site or Google data). Test-only.
import { updatesRpc } from './updates-fixtures';
import { monitoringRpc } from './monitoring-fixtures';

export type SeoScenario = 'connected' | 'unseen' | 'empty' | 'disconnected' | 'not_configured' | 'reauth';

export const LAST_DAY = '2026-12-03';
const DAY_MS = 86_400_000;
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (start: string, end: string) => Math.round((Date.parse(end) - Date.parse(start)) / DAY_MS) + 1;
const hex = (seed: string) => Array.from({ length: 64 }, (_, index) => ((seed.charCodeAt(index % seed.length) + index * 7) % 16).toString(16)).join('');
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const metrics = (clicks: number, impressions: number, position: number) =>
  ({ clicks, impressions, ctr: impressions ? Math.round((clicks / impressions) * 1e6) / 1e6 : null, position });

export const QUERIES = ['running shoes', 'buy trail running shoes', 'how to choose running shoes', 'shop example', 'waterproof hiking boots',
  'running shoes near me', 'best marathon shoes 2026', 'shoe size guide'];
export const PAGES = ['https://shop.example/', 'https://shop.example/running-shoes', 'https://shop.example/guides/choosing-running-shoes',
  'https://shop.example/hiking-boots', 'https://shop.example/size-guide'];
export const RECOMMENDATION_ID = uuid(901);

const RUN_ID = uuid(700);
const CONNECTION = {
  status: 'active', property_url: 'sc-domain:shop.example', property_type: 'domain', permission_level: 'siteOwner',
  connected_at: '2026-11-20T09:00:00Z', property_selected_at: '2026-11-20T09:01:00Z', last_sync_at: '2026-12-05T06:00:00Z',
  last_error_code: null, last_error_at: null, disconnected_at: null,
};

export function statusFor(scenario: SeoScenario) {
  const base = { status: 'ok', sync: null, audit: { run_id: RUN_ID, scope: 'site', finished_at: '2026-12-01T10:00:00Z', pages: 5 } };
  if (scenario === 'disconnected' || scenario === 'not_configured') return { ...base, connection: null, data: [], insights: null };
  if (scenario === 'reauth') {
    return { ...base, connection: { ...CONNECTION, status: 'reauth_required', last_error_code: 'GOOGLE_AUTH_REVOKED', last_error_at: '2026-12-04T06:00:00Z' },
      data: [], insights: null };
  }
  if (scenario === 'empty') return { ...base, connection: CONNECTION, data: [], insights: null };
  const inspections = scenario === 'unseen' ? { total: 1, by_verdict: { NEUTRAL: 1 }, last_inspected_at: '2026-12-05T09:00:00Z' } : null;
  return {
    ...base, connection: CONNECTION, inspections,
    sync: { id: uuid(800), status: 'succeeded', trigger: 'manual', range_start: '2026-09-05', range_end: LAST_DAY, rows_written: 1840, requests_made: 12,
      error_code: null, error_message: null, created_at: '2026-12-05T05:58:00Z', finished_at: '2026-12-05T06:00:00Z' },
    data: [{ search_type: 'web', first_date: '2026-09-05', last_date: LAST_DAY, days_fetched: 90 },
      { search_type: 'image', first_date: '2026-09-05', last_date: LAST_DAY, days_fetched: 90 }],
    insights: { generated_at: '2026-12-05T06:01:00Z', engine_version: 'seo-v1', classifier_version: 'intent-v1', extractor_version: 'content-v1',
      audit_run_id: RUN_ID, search_console_included: true, period_start: '2026-11-06', period_end: LAST_DAY, compare_start: '2026-10-09',
      compare_end: '2026-11-05', recommendations_open: 3, candidates: 4 },
  };
}

const FIRST_DAY = '2026-09-05';
const fetched = (date: string) => date >= FIRST_DAY && date <= LAST_DAY;
const dayClicks = (date: string) => 30 + ((Date.parse(date) / DAY_MS) * 7) % 23;
const dayImpressions = (date: string) => dayClicks(date) * 24 + ((Date.parse(date) / DAY_MS) * 13) % 97;
const dayPosition = (date: string) => Math.round((7 + ((Date.parse(date) / DAY_MS) % 5) * 0.4) * 10) / 10;

function totals(start: string, end: string, factor: number) {
  const days = Array.from({ length: daysBetween(start, end) }, (_, index) => addDays(start, index)).filter(fetched);
  const clicks = days.reduce((sum, day) => sum + Math.round(dayClicks(day) * factor), 0);
  const impressions = days.reduce((sum, day) => sum + Math.round(dayImpressions(day) * factor), 0);
  return { start, end, days_in_range: daysBetween(start, end), days_fetched: days.length, days_with_data: days.length,
    clicks: days.length ? clicks : null, impressions: days.length ? impressions : null, ctr: impressions ? clicks / impressions : null,
    position: days.length ? 7.6 : null };
}

type Args = Record<string, unknown>;

function performance(args: Args) {
  const start = String(args.p_start);
  const end = String(args.p_end);
  const compareStart = (args.p_compare_start as string | null) ?? null;
  const factor = args.p_search_type === 'image' ? 0.2 : 1;
  const series = Array.from({ length: daysBetween(start, end) }, (_, offset) => {
    const date = addDays(start, offset);
    const previous = compareStart ? addDays(compareStart, offset) : null;
    const on = fetched(date);
    const prevOn = previous ? fetched(previous) : null;
    return { offset, date, fetched: on, clicks: on ? Math.round(dayClicks(date) * factor) : null, impressions: on ? Math.round(dayImpressions(date) * factor) : null,
      position: on ? dayPosition(date) : null, previous_date: previous, previous_fetched: prevOn,
      previous_clicks: previous && prevOn ? Math.round(dayClicks(previous) * factor * 0.85) : null,
      previous_impressions: previous && prevOn ? Math.round(dayImpressions(previous) * factor * 0.9) : null,
      previous_position: previous && prevOn ? dayPosition(previous) + 0.6 : null };
  });
  return { status: 'ok', search_type: args.p_search_type, current: totals(start, end, factor),
    previous: compareStart ? totals(compareStart, String(args.p_compare_end), factor * 0.85) : null, series };
}

const list = <T>(items: T[], total = items.length) => ({ items, total, has_more: false, next_cursor: null, limit: 25, returned: items.length });
const coverage = { days_in_range: 28, days_fetched: 28, days_truncated: 0 };

function rowItems(dimension: string, comparing: boolean, q: string) {
  const keys = dimension === 'query' ? QUERIES : dimension === 'page' ? PAGES : dimension === 'device' ? ['MOBILE', 'DESKTOP', 'TABLET'] : ['usa', 'gbr', 'deu', 'ind'];
  return keys.filter((key) => key.includes(q)).map((key, index) => {
    const impressions = 4200 - index * 430;
    const clicks = Math.max(0, Math.round(impressions * (0.06 - index * 0.006)));
    const intent = dimension === 'query' ? (/buy|shop|near/.test(key) ? 'transactional' : /how|guide/.test(key) ? 'informational' : /best/.test(key) ? 'commercial' : 'unknown') : null;
    return { key, key_hash: hex(key), days: 28, current: metrics(clicks, impressions, 3.2 + index * 1.7),
      previous: comparing ? { ...metrics(Math.round(clicks * 0.8), impressions - 200, 4 + index * 1.7), observed: true } : null,
      intent, intent_signals: intent === 'transactional' ? [{ kind: 'modifier', value: key.split(' ')[0], suggests: 'transactional' }] : intent ? [] : null,
      saved: dimension === 'query' && index === 0 ? { id: uuid(500), tags: ['core'] } : null,
      page_key: dimension === 'page' ? hex(key) : null, audit_page: dimension === 'page' ? { id: uuid(600 + index), title: `Page ${index + 1}` } : null };
  });
}

function rows(args: Args) {
  const filters = (args.p_filters ?? {}) as { q?: string };
  const items = rowItems(String(args.p_dimension), args.p_compare_start !== null && args.p_compare_start !== undefined, filters.q ?? '');
  const limited = items.slice(0, Number(args.p_limit ?? 25));
  return { status: 'ok', dimension: args.p_dimension, coverage, previous_coverage: args.p_compare_start ? coverage : null,
    property: totals(String(args.p_start), String(args.p_end), 1), ...list(limited, items.length) };
}

/** A new site: every day was collected and Google reported nothing. */
function unseenPerformance(args: Args) {
  const zero = (value: { start: string; end: string; days_in_range: number; days_fetched: number } | null) =>
    value && { ...value, days_with_data: 0, clicks: 0, impressions: 0, ctr: null, position: null };
  const full = performance(args);
  return { ...full, current: zero(full.current), previous: zero(full.previous), series: full.series.map((day) => ({ ...day, clicks: day.fetched ? 0 : null,
    impressions: day.fetched ? 0 : null, position: null, previous_clicks: day.previous_fetched ? 0 : null, previous_impressions: day.previous_fetched ? 0 : null,
    previous_position: null })) };
}

const INDEXING = { type: 'indexing_conflict', priority: 'high', title: 'Google has not indexed the homepage', subject_kind: 'page', subject_query: null,
  evidence: { google_verdict: 'NEUTRAL', google_coverage_state: 'URL is unknown to Google' }, next_action: 'Open URL Inspection in Search Console and choose Request indexing.' };

const IDEAS = [['running shoes', 'service', 'covered', []], ['running shoes in pune', 'service_location', 'partial', ['pune']],
  ['custom insoles', 'service', 'none', ['custom', 'insoles']]].map(([phrase, kind, coverage, missing], index) => ({
  phrase, phrase_hash: hex(String(phrase)), cluster: index === 2 ? 'Custom insoles' : 'Running shoes', kind, coverage, missing_terms: missing, ideas_version: 'ideas-v1',
  page: coverage === 'none' ? null : { url: PAGES[1], page_key: hex(PAGES[1]), title: 'Running shoes | Shop Example' },
  intent: index === 1 ? 'transactional' : 'unknown', intent_signals: [], observed_in_search_console: false, saved: null }));

const RECOMMENDATIONS = [
  { type: 'low_ctr', priority: 'high', title: 'Low click-through rate for “running shoes”', subject_kind: 'query_page', subject_query: 'running shoes',
    evidence: { clicks: 168, impressions: 4200, ctr: 0.04, position: 3.2, position_bucket: '1–3', bucket_median_ctr: 0.11, bucket_queries: 6, threshold_factor: 0.5 } },
  { type: 'near_first_page', priority: 'medium', title: '“best marathon shoes 2026” is close to the first page', subject_kind: 'query', subject_query: 'best marathon shoes 2026',
    evidence: { clicks: 12, impressions: 1620, position: 11.4, position_range: '10–20' } },
  { type: 'topic_coverage', priority: 'low', title: 'No page title or heading mentions “trail running”', subject_kind: 'topic', subject_query: null,
    evidence: { offering: 'trail running', pages_checked: 5, in_search_queries: true } },
  { type: 'content_gap', priority: 'medium', title: 'No page focuses on “waterproof hiking boots”', subject_kind: 'query', subject_query: 'waterproof hiking boots',
    evidence: { query_impressions: 640, clicks: 4, position: 18.2, coverage: 'none', pages_checked: 5, demand_basis: 'Search Console impressions (observed)',
      threshold_min_impressions: 100 },
    effort: 'high', validation: 'Run a new Website Audit to confirm the page covers the topic, then watch the query’s impressions and position over the next period.',
    related: [{ type: 'metadata_alignment', title: 'Landing page does not mention “waterproof hiking boots”', relation: 'merged' }] },
].map((item, index) => ({
  id: index === 0 ? RECOMMENDATION_ID : uuid(902 + index), fingerprint: hex(item.title), engine_version: 'seo-v1', status: 'open',
  priority_basis: index === 0 ? 'About 290 additional clicks if CTR reached the bucket median' : 'Impressions in the period',
  effort: null, validation: null, related: [],
  subject_topic: item.type === 'topic_coverage' ? 'trail running' : null, subject_page: item.type === 'low_ctr' ? PAGES[1] : null,
  page_key: item.type === 'low_ctr' ? hex(PAGES[1]) : null, audit_page_id: item.type === 'low_ctr' ? uuid(601) : null,
  explanation: 'The rule compared this item with the measured data for the period and found the condition described in the title.',
  next_action: index === 0 ? 'Review the title and meta description of the landing page so they match the query.' : 'Review the page content for this topic.',
  limitations: ['Search Console reports sampled, rounded data.'], sources: index === 2 ? ['business_context', 'website_audit', 'search_console'] : ['search_console'],
  period_start: '2026-11-06', period_end: LAST_DAY, compare_start: null, compare_end: null,
  first_detected_at: '2026-11-21T06:00:00Z', last_detected_at: '2026-12-05T06:01:00Z', ...item,
}));

function recommendationList(scenario: SeoScenario, args: Args) {
  const filters = (args.p_filters ?? {}) as { priority?: string[]; type?: string[]; status?: string };
  const all = scenario === 'connected' ? RECOMMENDATIONS
    : scenario === 'unseen' ? [{ ...RECOMMENDATIONS[2], ...INDEXING, id: uuid(950), subject_topic: null, subject_page: PAGES[0], page_key: hex(PAGES[0]) }, RECOMMENDATIONS[2]] : [];
  const items = all.filter((item) => (!filters.priority?.length || filters.priority.includes(item.priority))
    && (!filters.type?.length || filters.type.includes(item.type)) && (filters.status ?? 'open') === item.status);
  const count = (key: 'type' | 'priority') => all.reduce<Record<string, number>>((acc, item) => ({ ...acc, [item[key]]: (acc[item[key]] ?? 0) + 1 }), {});
  const insights = scenario === 'connected' || scenario === 'unseen' ? { generated_at: '2026-12-05T06:01:00Z', engine_version: 'seo-v1', search_console_included: true,
    audit_run_id: RUN_ID, period_start: '2026-11-06', period_end: LAST_DAY, compare_start: null, compare_end: null } : null;
  return { status: 'ok', counts: { by_type: count('type'), by_priority: count('priority') }, insights, ...list(items.slice(0, Number(args.p_limit ?? 25))) };
}

const CANDIDATES = ['running shoes', 'trail running', 'size guide', 'hiking boots'].map((phrase, index) => ({
  phrase, phrase_hash: hex(phrase), page_count: 4 - index, occurrences: { title: 2, description: 1, h1: 1, subheading: index },
  business_terms: index < 2 ? ['running'] : [], relevance: index < 2 ? 'business_match' : index === 2 ? 'repeated_theme' : 'single_page',
  run_id: RUN_ID, extractor_version: 'content-v1', intent: index === 2 ? 'informational' : 'unknown', intent_signals: [],
  observed_in_search_console: index === 0, saved: null,
}));

function pageDetail(args: Args) {
  return { status: 'ok', page_key: args.p_page_key, url: PAGES[1], source: 'both', current: metrics(168, 4200, 3.2), previous: metrics(140, 4000, 3.6), coverage,
    series: [], queries: QUERIES.slice(0, 3).map((query, index) => ({ query, key_hash: hex(query), current: metrics(80 - index * 20, 1500 - index * 300, 3 + index) })),
    audit: { run_id: RUN_ID, page_id: uuid(601), url: PAGES[1], title: 'Running shoes | Shop Example', meta_description: null, http_status: 200,
      fetch_status: 'fetched', indexability: 'indexable', indexability_reasons: [], canonical_kind: 'self', h1_count: 1, word_count: 640, depth: 1,
      headings: [{ level: 1, text: 'Running shoes' }, { level: 2, text: 'Road running' }, { level: 2, text: 'Trail running' }],
      findings: [{ id: uuid(650), rule_id: 'metadata.description.missing', title: 'Meta description is missing', severity: 'medium', category: 'metadata' }],
      candidates: [{ phrase: 'running shoes', relevance: 'business_match' }] },
    inspection: { url: PAGES[1], property_url: 'sc-domain:shop.example', verdict: 'PASS', coverage_state: 'Submitted and indexed',
      indexing_state: 'INDEXING_ALLOWED', robots_txt_state: 'ALLOWED', page_fetch_state: 'SUCCESSFUL', crawled_as: 'MOBILE',
      last_crawl_time: '2026-12-01T08:00:00Z', google_canonical: PAGES[1], user_canonical: PAGES[1], canonical_match: true,
      inspected_at: '2026-12-05T09:00:00Z', last_error_code: null, last_error_at: null },
    recommendations: [{ id: RECOMMENDATION_ID, type: 'low_ctr', priority: 'high', title: RECOMMENDATIONS[0].title }] };
}

const CHANGES: Record<string, { key: string; current: number[] | null; previous: number[] | null }[]> = {
  losses: [{ key: 'running shoes', current: [168, 4200, 3.2], previous: [240, 4300, 2.6] }],
  gains: [{ key: 'buy trail running shoes', current: [60, 900, 4.1], previous: [31, 700, 5.2] }],
  new: [{ key: 'waterproof hiking boots', current: [4, 640, 18.2], previous: null }],
  lost: [],
};

function changes(args: Args) {
  const kind = String(args.p_kind);
  const items = (CHANGES[kind] ?? []).map((row) => ({ key: row.key, key_hash: hex(row.key), page_key: null, kind,
    current: row.current ? metrics(row.current[0], row.current[1], row.current[2]) : null,
    previous: row.previous ? metrics(row.previous[0], row.previous[1], row.previous[2]) : null }));
  return { status: 'ok', dimension: args.p_dimension, kind, min_impressions: args.p_min_impressions ?? 10, coverage, previous_coverage: coverage,
    comparable: true, property: totals(String(args.p_start), String(args.p_end), 1),
    property_previous: totals(String(args.p_compare_start), String(args.p_compare_end), 1),
    row_sums: { current_clicks: 232, current_impressions: 5740, previous_clicks: 271, previous_impressions: 5000 },
    counts: { gains: 1, losses: 1, new: 1, lost: 0, unchanged: 4 }, ...list(items) };
}

function queryDetail(args: Args) {
  const query = QUERIES.find((item) => hex(item) === args.p_query_hash) ?? QUERIES[0];
  return { status: 'ok', query, key_hash: hex(query), current: metrics(168, 4200, 3.2), previous: metrics(140, 4000, 3.6),
    series: Array.from({ length: 20 }, (_, index) => ({ date: addDays('2026-11-06', index), clicks: 6, impressions: 150, position: 3.2 })),
    coverage, pages_coverage: coverage,
    pages: PAGES.slice(1, 3).map((url, index) => ({ url, page_key: hex(url), current: metrics(150 - index * 130, 3600 - index * 3000, 3 + index * 5),
      audit_page: { id: uuid(601 + index), title: `Page ${index + 2}` } })),
    intent: { intent: 'unknown', signals: [], classifier_version: 'intent-v1', classified_at: '2026-12-05T06:01:00Z' },
    saved: { id: uuid(500), tags: ['core'] }, recommendations: [{ id: RECOMMENDATION_ID, type: 'low_ctr', priority: 'high', title: RECOMMENDATIONS[0].title }] };
}

function pages(scenario: SeoScenario, args: Args) {
  const withData = scenario === 'connected';
  const items = PAGES.map((url, index) => ({
    page_key: hex(url), url, source: withData ? (index === 4 ? 'audit' : 'both') : 'audit',
    current: withData && index !== 4 ? metrics(400 - index * 80, 9000 - index * 1500, 2 + index * 2) : null,
    previous: withData && index !== 4 ? { ...metrics(380 - index * 80, 8800 - index * 1500, 2.4 + index * 2), observed: true } : null,
    audit: { page_id: uuid(600 + index), title: `Page ${index + 1}`, http_status: 200, indexability: 'indexable', findings: index % 3 },
    opportunities: index === 1 ? 1 : 0,
  }));
  const filters = (args.p_filters ?? {}) as { source?: string };
  const filtered = filters.source ? items.filter((item) => item.source === filters.source) : items;
  return { status: 'ok', by_source: { both: withData ? 4 : 0, search_console: 0, audit: withData ? 1 : 5 }, audit_run_id: RUN_ID, coverage, ...list(filtered) };
}

/** The response of one SEO RPC for a scenario; unknown functions answer not_found. */
export function seoRpc(fn: string, args: Args, scenario: SeoScenario): unknown {
  switch (fn) {
    case 'seo_status': return statusFor(scenario);
    case 'seo_performance': return scenario === 'unseen' ? unseenPerformance(args) : performance(args);
    case 'seo_rows': return scenario === 'unseen' ? { ...rows(args), ...list([]) } : rows(args);
    case 'seo_keyword_ideas': return { status: 'ok', items: scenario === 'connected' || scenario === 'unseen' ? IDEAS : [] };
    case 'seo_query': return queryDetail(args);
    case 'seo_pages': return pages(scenario, args);
    case 'seo_page': return pageDetail(args);
    case 'seo_changes': return changes(args);
    case 'seo_candidates': return { status: 'ok', ...list(scenario === 'connected' ? CANDIDATES : []) };
    case 'seo_saved_keywords_list':
      return { status: 'ok', tags: scenario === 'connected' ? ['core'] : [], ...list(scenario === 'connected' ? [{ id: uuid(500), keyword: 'running shoes',
        key_hash: hex('running shoes'), source: 'search_console', tags: ['core'], created_at: '2026-11-22T10:00:00Z', current: metrics(168, 4200, 3.2),
        previous: null, observed_in_range: true, intent: 'unknown', intent_signals: [] }] : []) };
    case 'seo_recommendation_list': return recommendationList(scenario, args);
    case 'seo_recommendation': {
      const found = RECOMMENDATIONS.find((item) => item.id === args.p_recommendation_id);
      return found ? { status: 'ok', recommendation: found } : { status: 'not_found' };
    }
    default: return monitoringRpc(fn, args, scenario) ?? updatesRpc(fn, args) ?? { status: 'not_found' };
  }
}

/** The search-console Edge Function's answer to a read-only action. */
export function searchConsoleFunction(body: { action?: string }, scenario: SeoScenario): unknown {
  if (body.action === 'config') return { success: true, configured: scenario !== 'not_configured' };
  if (body.action === 'properties') {
    return { success: true, selected: 'sc-domain:shop.example', properties: [{ siteUrl: 'sc-domain:shop.example', type: 'domain', permissionLevel: 'siteOwner',
      match: 'exact', selectable: true, note: 'Covers this website.' }] };
  }
  return null;
}
