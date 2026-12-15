import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareSnapshots } from '../supabase/functions/_shared/competitors/analysis/changes.ts';
import { buildReport } from '../supabase/functions/_shared/competitors/analysis/report.ts';
import { COMPETITOR_ENGINE_VERSION, type AnalysisInputs, type Opportunity } from '../supabase/functions/_shared/competitors/analysis/types.ts';
import { crawlScenario, OWN_DOMAIN, RIVAL_A, RIVAL_B, RIVAL_BLOCKED, RIVAL_LOW, scenarioCompetitor, scenarioInputs } from './helpers/competitor-scenario.ts';

const NOW = Date.UTC(2026, 11, 2);
const run = (inputs: AnalysisInputs) => buildReport(inputs, NOW);
const find = (items: Opportunity[], key: string) => items.find((item) => item.key === key);

test('positioning quotes what each homepage says, with its page, and keeps inferred readings apart', async () => {
  const { report } = run(await scenarioInputs());
  const a = report.positioning.find((item) => item.id === 'a');
  assert.equal(a?.statements[0].text, 'Mobile app development for startups');
  assert.equal(a?.statements[0].url, `https://${RIVAL_A}/`);
  assert.ok(a?.audiences.some((item) => /startups/.test(item.text)));
  assert.ok(a?.locations.some((item) => item.name === 'Bengaluru' && item.target));
  assert.ok(a?.trust.some((item) => item.kind === 'clients' || item.kind === 'testimonials'));
  assert.ok(a?.inferred.every((item) => item.rule.length > 10), 'every inferred line names its rule');
  const b = report.positioning.find((item) => item.id === 'b');
  assert.ok(b?.industries.some((item) => /healthcare/i.test(item.text)));
  assert.ok(b?.locations.some((item) => item.name === 'UAE' && item.target));
});

test('topics compare offerings first; a competitor topic without a link to the business stays "other"', async () => {
  const { report } = run(await scenarioInputs());
  const topic = (label: string) => report.topics.find((item) => item.label === label);
  assert.equal(topic('Mobile App Development')?.own.state, 'mentioned');
  assert.equal(topic('Web Development')?.own.state, 'dedicated');
  assert.equal(topic('AI Solutions')?.own.state, 'not_found');
  assert.deepEqual(topic('AI Solutions')?.competitors.map((cell) => cell.state), ['dedicated', 'dedicated']);
  assert.equal(topic('App Maintenance')?.kind, 'related');
  assert.equal(topic('Furniture Rental')?.kind, 'other');
});

test('opportunities carry evidence, relevance, action and limits; irrelevant gaps are not suggested', async () => {
  const { opportunities } = run(await scenarioInputs());
  const ai = find(opportunities, 'service:ai');
  assert.equal(ai?.type, 'missing_service_coverage');
  assert.equal(ai?.basis, 'observed_gap');
  assert.equal(ai?.priority, 'high');
  assert.deepEqual(ai?.evidence.map((item) => item.domain), [RIVAL_A, RIVAL_B]);
  assert.equal(opportunities.find((item) => item.type === 'weak_topic_coverage')?.topic, 'Mobile App Development');
  assert.equal(opportunities.find((item) => item.type === 'differentiation')?.topic, 'UI/UX Design');
  for (const type of ['missing_questions', 'unclear_positioning', 'location_coverage', 'structured_data', 'decision_support', 'industry_content', 'content_expansion', 'internal_linking', 'related_service']) {
    assert.ok(opportunities.some((item) => item.type === type), type);
  }
  assert.ok(!opportunities.some((item) => /furniture/i.test(`${item.title} ${item.topic}`)), 'an unrelated competitor service is not an opportunity');
  for (const item of opportunities) {
    assert.match(item.key, /^[a-z0-9_:.-]{1,120}$/);
    assert.ok(item.evidence.length + item.own_evidence.length > 0, item.key);
    for (const text of [item.action, item.relevance_reason, item.priority_rationale, item.verification, item.limitations]) assert.ok(text.length > 10, item.key);
    assert.doesNotMatch(JSON.stringify({ ...item, limitations: '' }), /will rank|rank higher|traffic|guarantee(?! )|market share|authority/i, item.key);
  }
  assert.equal(new Set(opportunities.map((item) => item.key)).size, opportunities.length);
});

test('with part of the own site unseen, gaps are uncertain, ranked lower and never called missing', async () => {
  const inputs = await scenarioInputs();
  const snapshot = inputs.own.snapshot;
  assert.ok(snapshot);
  const partial = { ...snapshot, sitemap: { ...snapshot.sitemap, candidates: 80, listed_complete: true } };
  const { report, opportunities } = run({ ...inputs, own: { ...inputs.own, snapshot: partial } });
  assert.equal(report.own_coverage.level, 'partial');
  const ai = find(opportunities, 'service:ai');
  assert.equal(ai?.basis, 'uncertain_gap');
  assert.equal(ai?.priority, 'medium');
  assert.match(ai?.title ?? '', /^Check whether/);
  assert.ok(!opportunities.some((item) => item.basis === 'observed_gap'));
  assert.equal(report.topics.find((item) => item.label === 'AI Solutions')?.own.state, 'uncertain');
});

test('a full Website Audit prevents a false gap; an old audit does not count', async () => {
  const inputs = await scenarioInputs();
  const page = { url: `https://${OWN_DOMAIN}/ai-solutions`, url_key_hash: 'a'.repeat(64), title: 'AI Solutions | Harbour Pixel', meta_description: null, fetch_status: 'fetched',
    headings: [{ level: 1, text: 'AI Solutions', landmark: 'main' }] };
  const fresh = run({ ...inputs, audit: { scope: 'site', finishedAt: '2026-11-20T00:00:00Z', pages: [page] } });
  assert.equal(fresh.report.topics.find((item) => item.label === 'AI Solutions')?.own.state, 'dedicated');
  assert.equal(find(fresh.opportunities, 'service:ai'), undefined);
  const old = run({ ...inputs, audit: { scope: 'site', finishedAt: '2026-01-01T00:00:00Z', pages: [page] } });
  assert.ok(find(old.opportunities, 'service:ai'));
});

test('without any page of the own site, nothing is reported as missing and nothing technical is claimed about it', async () => {
  const { report, opportunities } = run(await scenarioInputs({ own: { snapshot: null, crawledAt: null } }));
  assert.equal(report.own_coverage.level, 'none');
  assert.deepEqual(opportunities, []);
  assert.ok(report.technical.every((row) => row.cells.find((cell) => cell.id === 'own')?.cell === null));
});

test('a low-relevance competitor is shown but never creates an opportunity', async () => {
  const { report, opportunities } = run(await scenarioInputs({ competitors: [await scenarioCompetitor('low', RIVAL_LOW, 'low')] }));
  assert.equal(report.sites.find((site) => site.id === 'low')?.pages_inspected, 2);
  assert.deepEqual(opportunities, []);
});

test('technical rows compare equal samples as counts and never as a score', async () => {
  const { report } = run(await scenarioInputs({ audit: { scope: 'site', finishedAt: '2026-11-20T00:00:00Z', pages: Array.from({ length: 40 }, (_, i) => ({
    url: `https://${OWN_DOMAIN}/extra-${i}`, url_key_hash: null, title: null, meta_description: null, fetch_status: 'fetched', headings: [] })) } }));
  const title = report.technical.find((row) => row.key === 'title');
  const own = title?.cells.find((cell) => cell.id === 'own')?.cell;
  assert.ok(own && 'of' in own && own.of === 5, 'the 40 audited pages are not mixed into the sample');
  assert.doesNotMatch(JSON.stringify(report.technical), /score|%|percent/i);
  const linked = report.technical.find((row) => row.key === 'linked')?.cells.find((cell) => cell.id === 'own')?.cell;
  assert.deepEqual(linked, { met: 3, of: 4 });
});

test('keyword ideas are inferred from named pages, marked measured only by Search Console, without figures', async () => {
  const { report } = run(await scenarioInputs({ queries: ['mobile app development'], savedKeywords: ['ai solutions'] }));
  const keyword = (phrase: string) => report.keywords.find((item) => item.phrase === phrase);
  assert.equal(keyword('mobile app development')?.in_search_console, true);
  assert.equal(keyword('ai solutions')?.saved, true);
  assert.equal(keyword('ai solutions')?.in_search_console, false);
  assert.ok(keyword('mobile app development in bengaluru')?.evidence.length);
  assert.ok(report.keywords.some((item) => item.kind === 'question'));
  for (const item of report.keywords) {
    assert.ok(item.evidence.length > 0 && item.basis.includes('competitor_page'), item.phrase);
    assert.doesNotMatch(item.phrase, /lattice|quill/);
    assert.deepEqual(Object.keys(item).filter((name) => /volume|difficulty|cpc|rank|position|traffic/.test(name)), []);
  }
  assert.ok(!report.keywords.some((item) => /furniture/.test(item.phrase)));
});

test('a blocked competitor is listed with no pages and produces no claims', async () => {
  const blocked = await scenarioCompetitor('x', RIVAL_BLOCKED, 'high');
  assert.equal(blocked.lastFailed, true);
  const { report, opportunities } = run(await scenarioInputs({ competitors: [blocked] }));
  assert.equal(report.sites.find((site) => site.id === 'x')?.pages_inspected, 0);
  assert.deepEqual(opportunities, []);
  assert.ok(report.limitations.some((line) => /could not be read/.test(line)));
});

test('the report is deterministic and versioned; without business context it says so', async () => {
  const inputs = await scenarioInputs();
  assert.deepEqual(run(inputs), run(inputs));
  assert.equal(run(inputs).report.engine_version, COMPETITOR_ENGINE_VERSION);
  const bare = run({ ...inputs, business: null });
  assert.deepEqual(bare.report.keywords, []);
  assert.ok(!bare.opportunities.some((item) => item.relevance === 'high' && item.type === 'missing_service_coverage'));
  assert.ok(bare.report.limitations[0].includes('business context is empty'));
});

test('changes: an unchanged website produces none; a first analysis has nothing to compare', async () => {
  const first = await crawlScenario(RIVAL_B);
  assert.equal(compareSnapshots(null, first).reason, 'first_analysis');
  const again = compareSnapshots(first, await crawlScenario(RIVAL_B, 1, NOW));
  assert.deepEqual(again.changes, []);
  assert.equal(again.compared, 7);
  assert.equal(again.not_reassessed, 0);
});

test('changes: titles, description, positioning, a new service page and a page that answers 404', async () => {
  const before = await crawlScenario(RIVAL_A, 1);
  const after = await crawlScenario(RIVAL_A, 2);
  const result = compareSnapshots(before, after);
  const kinds = result.changes.map((item) => item.kind);
  for (const kind of ['title', 'description', 'positioning', 'new_service_topic', 'sitemap_removed']) assert.ok(kinds.includes(kind as never), kind);
  const topic = result.changes.find((item) => item.kind === 'new_service_topic');
  assert.equal(topic?.after, 'Legacy App Modernisation');
  assert.equal(result.not_reassessed, 1, 'the process page left the sample: not reassessed, not removed');
  assert.match(result.changes.find((item) => item.kind === 'sitemap_removed')?.summary ?? '', /may still exist/);
  assert.ok(!result.changes.some((item) => /removed from|deleted/i.test(item.summary)));
  assert.deepEqual(result.changes.map((item) => item.fingerprint), compareSnapshots(before, after).changes.map((item) => item.fingerprint));
  assert.ok(result.changes.every((item) => /^[0-9a-f]{16}$/.test(item.fingerprint)));
});

test('changes: 404 is confirmed as unavailable; a timeout is only not reassessed; unknown earlier lists prove nothing new', async () => {
  const before = await crawlScenario(RIVAL_B);
  const withPage = (outcome: 'http_error' | 'timeout', status: number | null) => ({ ...before, pages: before.pages.map((page, index) => (index === 1 ? { ...page, outcome, http_status: status } : page)) });
  assert.deepEqual(compareSnapshots(before, withPage('http_error', 404)).changes.map((item) => item.kind), ['page_unavailable']);
  const timeout = compareSnapshots(before, withPage('timeout', null));
  assert.deepEqual([timeout.changes.length, timeout.not_reassessed], [0, 1]);
  const partial = { ...before, pages: before.pages.slice(0, 2), sitemap: { ...before.sitemap, listed: [], listed_complete: false } };
  const unknown = compareSnapshots(partial, before);
  assert.deepEqual([unknown.changes.length, unknown.newly_inspected], [0, 5]);
});

test('changes: a new crawler version is never compared with an old one', async () => {
  const before = await crawlScenario(RIVAL_A);
  assert.equal(compareSnapshots({ ...before, extractor_version: 'older' }, before).reason, 'reader_changed');
});
