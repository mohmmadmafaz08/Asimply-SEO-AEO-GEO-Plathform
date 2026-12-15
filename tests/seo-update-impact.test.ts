import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessSite, consistentWeekdays } from '../supabase/functions/_shared/seo/updates/impact/assess.ts';
import { establishedLandingChanges, findingsOnDecliningPages, markContributors, markKeywords, parseImpactEvidence, topicRows } from '../supabase/functions/_shared/seo/updates/impact/evidence.ts';
import { investigate } from '../supabase/functions/_shared/seo/updates/impact/investigate.ts';
import { recoveryPlan } from '../supabase/functions/_shared/seo/updates/impact/recovery.ts';
import { type ImpactStore, runImpact } from '../supabase/functions/_shared/seo/updates/impact/run.ts';
import { daysBetween, overlapping, planWindows, type UpdateRef } from '../supabase/functions/_shared/seo/updates/impact/windows.ts';
import { siteSeries } from '../supabase/functions/_shared/seo/monitoring/series.ts';
import { DEFAULT_MONITORING_THRESHOLDS as T } from '../supabase/functions/_shared/seo/monitoring/thresholds.ts';
import { addDays } from '../supabase/functions/_shared/seo/sync/plan.ts';

const CORE: UpdateRef = { id: '00000000-0000-4000-8000-0000000000c1', kind: 'core_update', title: 'November 2026 core update', status: 'completed',
  start_date: '2026-10-01', end_date: '2026-10-10', revision: 1 };

type Day = { clicks: number; impressions: number; position?: number } | null;
/** Site days from start to end; value(date) null = not fetched. */
function days(start: string, end: string, value: (date: string) => Day) {
  const out = [];
  for (let date = start; date <= end; date = addDays(date, 1)) {
    const v = value(date);
    out.push(v ? { date, fetched: true, clicks: v.clicks, impressions: v.impressions, position: v.position ?? 6 }
      : { date, fetched: false, clicks: null, impressions: null, position: null });
  }
  return out;
}
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
const weekly = (base: number) => (date: string) => (weekday(date) === 0 || weekday(date) === 6 ? Math.round(base / 2) : base);

test('windows: equal whole weeks around the rollout, pending while ongoing or too recent, Discover not applicable', () => {
  const final = planWindows(CORE, '2026-11-20');
  assert.equal(final.kind, 'assess');
  if (final.kind !== 'assess') return;
  assert.equal(final.stage, 'final');
  assert.equal(final.days, 28);
  assert.deepEqual(final.baseline, { start: '2026-09-03', end: '2026-09-30' });
  assert.deepEqual(final.post, { start: '2026-10-11', end: '2026-11-07' });
  assert.equal(daysBetween(final.baseline.start, final.baseline.end), daysBetween(final.post.start, final.post.end), 'equal length');
  assert.equal(final.days % 7, 0, 'whole weeks: each window has every weekday 4 times');

  const early = planWindows(CORE, '2026-10-31');
  assert.equal(early.kind === 'assess' && early.stage, 'early');
  assert.equal(early.kind === 'assess' && early.days, 21);

  const recent = planWindows(CORE, '2026-10-20');
  assert.equal(recent.kind, 'pending');
  assert.match(recent.kind === 'pending' ? recent.detail : '', /from 2026-10-24/);

  const ongoing = planWindows({ ...CORE, status: 'ongoing', end_date: null }, '2026-10-18');
  assert.equal(ongoing.kind, 'pending');
  if (ongoing.kind === 'pending') {
    assert.equal(ongoing.days, 14);
    assert.deepEqual(ongoing.post, { start: '2026-10-05', end: '2026-10-18' });
  }
  assert.equal(planWindows({ ...CORE, status: 'ongoing', end_date: null }, '2026-10-03').kind, 'pending');
  assert.equal(planWindows({ ...CORE, kind: 'discover_update' }, '2026-12-01').kind, 'not_applicable');
  assert.equal(planWindows(CORE, null).kind, 'no_data');
  assert.equal(planWindows(CORE, '2026-09-01').kind, 'no_data', 'data ends before the update');
});

test('overlapping updates are listed with the windows they touch', () => {
  const spam: UpdateRef = { ...CORE, id: '00000000-0000-4000-8000-0000000000s1', kind: 'spam_update', title: 'Spam update', start_date: '2026-10-20', end_date: '2026-10-22' };
  const old: UpdateRef = { ...CORE, id: '00000000-0000-4000-8000-0000000000o1', title: 'Old', start_date: '2026-05-01', end_date: '2026-05-10' };
  const plan = planWindows(CORE, '2026-11-20');
  if (plan.kind !== 'assess') throw new Error('plan');
  const found = overlapping(CORE, [CORE, spam, old], plan, '2026-11-20');
  assert.deepEqual(found.map((o) => [o.title, o.during]), [['Spam update', ['post']]]);
});

function windowsOf(dataThrough: string) {
  const plan = planWindows(CORE, dataThrough);
  if (plan.kind !== 'assess') throw new Error('expected assess');
  return plan;
}
const W = windowsOf('2026-11-20');

test('classification: decline, improvement, no material change and mixed, with weekday consistency', () => {
  const before = (date: string) => date < CORE.start_date;
  const declined = siteSeries(days('2026-08-01', '2026-11-20', (d) => ({ clicks: before(d) ? weekly(60)(d) : weekly(30)(d), impressions: weekly(2000)(d) })));
  const decline = assessSite(declined, W, T, { decline: false, improvement: false });
  assert.equal(decline.outcome, 'decline');
  assert.deepEqual(decline.metrics.filter((m) => m.material).map((m) => m.metric).sort(), ['clicks', 'ctr']);
  assert.equal(decline.metrics.find((m) => m.metric === 'clicks')!.daysConsistent, 28);
  assert.equal(consistentWeekdays(declined, W.baseline, W.post, 'clicks', 'decline'), 28);

  const improved = siteSeries(days('2026-08-01', '2026-11-20', (d) => ({ clicks: before(d) ? weekly(30)(d) : weekly(50)(d), impressions: before(d) ? weekly(1500)(d) : weekly(2500)(d) })));
  assert.equal(assessSite(improved, W, T, { decline: false, improvement: false }).outcome, 'improvement');

  const flat = siteSeries(days('2026-08-01', '2026-11-20', (d) => ({ clicks: weekly(40)(d), impressions: weekly(2000)(d) })));
  const stable = assessSite(flat, W, T, { decline: false, improvement: false });
  assert.equal(stable.outcome, 'no_material_change', 'a weekly pattern alone is not a change');
  assert.equal(assessSite(flat, W, T, { decline: true, improvement: true }).outcome, 'mixed', 'pages moved both ways');

  const split = siteSeries(days('2026-08-01', '2026-11-20', (d) => ({ clicks: before(d) ? 60 : 30, impressions: before(d) ? 2000 : 3500 })));
  assert.equal(assessSite(split, W, T, { decline: false, improvement: false }).outcome, 'mixed', 'impressions up, clicks down');
});

test('a short spike is not a material change: consistency over the post window is required', () => {
  const spike = siteSeries(days('2026-08-01', '2026-11-20', (d) => ({ clicks: d >= '2026-10-11' && d <= '2026-10-15' ? 5 : 40, impressions: 2000 })));
  assert.equal(assessSite(spike, W, T, { decline: false, improvement: false }).outcome, 'no_material_change');
});

test('missing days and low volume give insufficient data, never zero', () => {
  const gap = siteSeries(days('2026-08-01', '2026-11-20', (d) => (d === '2026-10-20' ? null : { clicks: 40, impressions: 2000 })));
  const missing = assessSite(gap, W, T, { decline: false, improvement: false });
  assert.equal(missing.outcome, 'insufficient_data');
  assert.equal(missing.unavailable, 1);
  assert.match(missing.detail, /never treated as zero/);
  const quiet = siteSeries(days('2026-08-01', '2026-11-20', (d) => ({ clicks: d < CORE.start_date ? 2 : 0, impressions: 20 })));
  const low = assessSite(quiet, W, T, { decline: false, improvement: false });
  assert.equal(low.outcome, 'insufficient_data');
  assert.match(low.detail, /too low/);
  const zero = siteSeries(days('2026-08-01', '2026-11-20', () => ({ clicks: 0, impressions: 0 })));
  const none = assessSite(zero, W, T, { decline: false, improvement: false });
  assert.equal(none.outcome, 'insufficient_data', 'a site without traffic: no division by zero, no class');
  assert.ok(none.metrics.every((m) => m.relative === null || Number.isFinite(m.relative)));
});

const contributor = (label: string, key: string, side: 'decline' | 'improvement', previous: number, current: number, prevImpr = 1000, curImpr = 1000) => ({
  side, label, key, page_key: key, current: { clicks: current, impressions: curImpr, ctr: null, position: 5 },
  previous: { clicks: previous, impressions: prevImpr, ctr: null, position: 5 } });
const KEY_A = 'a'.repeat(64);
const KEY_B = 'b'.repeat(64);
const FINGERPRINT = 'f'.repeat(64);
const FINDING_ID = '11111111-1111-4111-8111-111111111111';
const RUN_NEW = '22222222-2222-4222-8222-222222222222';
const RUN_OLD = '33333333-3333-4333-8333-333333333333';

function evidenceDoc(overrides: Record<string, unknown> = {}) {
  return {
    pages: [contributor('https://s.test/a', KEY_A, 'decline', 400, 150), contributor('https://s.test/b', KEY_B, 'decline', 200, 100, 1000, 400),
      contributor('https://s.test/c', 'c'.repeat(64), 'improvement', 10, 12)],
    queries: [], devices: null, countries: null,
    coverage: { query: { days_in_range: 66, days_fetched: 66, days_truncated: 0 } },
    keywords: [], landing_changes: [{ query: 'plumber', key: 'd'.repeat(64), before: { page: 'https://s.test/a', page_key: KEY_A, clicks: 30 },
      after: { page: 'https://s.test/b', page_key: KEY_B, clicks: 20 } }],
    breadth: { queries: 40, down: 30, up: 2 },
    inspections: [{ page_key: KEY_A, page: 'https://s.test/a', verdict: 'FAIL', coverage_state: 'Crawled - currently not indexed',
      indexing_state: null, robots_txt_state: null, page_fetch_state: null, canonical_match: true, inspected_at: '2026-11-01T00:00:00Z' }],
    audit: { latest: { run_id: RUN_NEW, finished_at: '2026-11-01T00:00:00Z', scope: 'site' }, before: { run_id: RUN_OLD, finished_at: '2026-09-01T00:00:00Z', scope: 'site' },
      new_total: 1, not_comparable: 0 },
    new_findings: [{ id: FINDING_ID, fingerprint: FINGERPRINT, run_id: RUN_NEW, rule_id: 'metadata.title.missing', severity: 'high', category: 'metadata', title: 'Missing title',
      page: 'https://s.test/b', page_key: KEY_B }],
    website_changes: [{ task_id: '44444444-4444-4444-8444-444444444444', title: 'Set the SEO title', action_type: 'set_seo_title', event: 'applied',
      page: 'https://s.test/a', page_key: KEY_A, at: '2026-10-05T00:00:00Z' }],
    ...overrides,
  };
}

const CAUSAL = /\b(caused|because of|due to|penali[sz]ed|competitors? (outranked|took)|guarantee|will (recover|rank|increase))\b/i;

test('investigation: evidence levels, sources and limitations; no cause is asserted', () => {
  const evidence = parseImpactEvidence(evidenceDoc());
  const pages = markContributors(evidence.pages, T, 28);
  assert.deepEqual(pages.map((p) => p.material), [true, true, false], 'small changes are not material');
  const items = investigate({ update: CORE, outcome: 'decline', evidence, pages, segments: [], keywords: [], siteClicks: -0.4, overlaps: [], changeRatio: T.change_ratio,
    seasonality: { available: true, clicks_relative: -0.05, impressions_relative: 0.01, baseline: W.baseline, post: W.post } });
  const level = (key: string) => items.find((item) => item.key === key)?.level;
  assert.equal(level('update-timing'), 'possible');
  assert.equal(level('audit-findings-declining'), 'supported');
  assert.equal(level('inspection-problems'), 'supported');
  assert.equal(level('changes-applied'), 'observed');
  assert.equal(level('landing-changes'), 'observed');
  assert.equal(level('broad-impression-decline'), 'possible');
  assert.equal(level('seasonality'), 'observed');
  assert.equal(level('not-measured'), 'insufficient');
  for (const item of items) {
    assert.doesNotMatch(item.detail, /^(https?:)?\/\//, `${item.key}: masking would read the whole text as one URL`);
    assert.ok(item.source && item.limitations && item.relevance, `${item.key} has source, relevance and limitations`);
    assert.doesNotMatch(`${item.title} ${item.detail} ${item.relevance}`, CAUSAL, item.key);
  }
  const none = investigate({ update: CORE, outcome: 'no_material_change', evidence: parseImpactEvidence({ ...evidenceDoc(), audit: { latest: null, before: null } }),
    pages: [], segments: [], keywords: [], siteClicks: 0, overlaps: [{ id: 'x', kind: 'spam_update', title: 'Spam', during: ['post'] }], changeRatio: T.change_ratio, seasonality: null });
  assert.equal(none.find((item) => item.key === 'audit-comparison')?.level, 'insufficient');
  assert.equal(none.find((item) => item.key === 'seasonality-unknown')?.level, 'insufficient');
  assert.equal(none.find((item) => item.key === 'update-timing'), undefined, 'no change: the update is not offered as an explanation');
  assert.equal(none.find((item) => item.key === 'overlapping-updates')?.level, 'observed');
});

test('recovery plan: three groups, stable keys, executable metadata items, no promises', () => {
  const evidence = parseImpactEvidence(evidenceDoc());
  const pages = markContributors(evidence.pages, T, 28);
  const investigation = investigate({ update: CORE, outcome: 'decline', evidence, pages, segments: [], keywords: [], siteClicks: -0.4, overlaps: [], changeRatio: T.change_ratio, seasonality: null });
  const items = recoveryPlan({ update: CORE, outcome: 'decline', evidence, pages, investigation, availableFrom: null, docsUrl: 'https://developers.google.com/search/updates/core-updates' });
  assert.deepEqual([...new Set(items.map((item) => item.group))], ['immediate', 'short_term', 'monitoring']);
  for (const item of items) {
    assert.match(item.key, /^[a-z0-9_:.-]{1,120}$/);
    for (const field of ['title', 'problem', 'action', 'priority_rationale', 'verification', 'limitations'] as const) assert.ok(item[field], `${item.key}.${field}`);
    assert.doesNotMatch(`${item.title} ${item.action} ${item.verification}`, CAUSAL, item.key);
  }
  const keys = items.map((item) => item.key);
  assert.ok(keys.includes(`index:${KEY_A.slice(0, 16)}`));
  const findingKey = `finding:${FINGERPRINT.slice(0, 32)}`;
  assert.ok(keys.includes(findingKey), 'keyed by fingerprint: the decision survives the next audit');
  const known = new Set([...investigation, ...items].map((item) => item.key));
  for (const item of items) for (const key of [...item.evidence, ...item.dependencies]) assert.ok(known.has(key), `${item.key} refers to ${key}, which exists`);
  assert.deepEqual(items.find((item) => item.key === findingKey)!.action_types, ['set_seo_title']);
  assert.ok(keys.includes('manual-actions'));
  const page = items.find((item) => item.key === `ctr:${KEY_A.slice(0, 16)}`)!;
  assert.deepEqual(page.dependencies, [`index:${KEY_A.slice(0, 16)}`], 'indexing comes before content work on the same page');
  assert.match(page.action, /developers\.google\.com/);
  assert.deepEqual(page.action_types, ['set_seo_title', 'set_meta_description'], 'clicks fell while impressions held: the search snippet is reviewed');
  const ctr = items.find((item) => item.key === `page:${KEY_B.slice(0, 16)}` || item.key === `ctr:${KEY_B.slice(0, 16)}`)!;
  assert.equal(ctr.key.startsWith('page:'), true, 'impressions fell too: a content review, not a snippet rewrite');
  assert.equal(new Set(keys).size, keys.length);
  assert.deepEqual(recoveryPlan({ update: CORE, outcome: 'pending', evidence, pages, investigation: [], availableFrom: '2026-10-24', docsUrl: null })
    .map((item) => item.key), ['wait-for-data']);
  assert.deepEqual(recoveryPlan({ update: CORE, outcome: 'improvement', evidence: parseImpactEvidence({}), pages: [], investigation: [], availableFrom: null, docsUrl: null })
    .map((item) => item.key), ['reassess']);
});

function memoryImpactStore(site: ReturnType<typeof days>, updates: (UpdateRef & { docs_url?: string | null })[], evidence = evidenceDoc()) {
  let generation = 0;
  const saved: { generation: number; assessments: Record<string, unknown>[] }[] = [];
  let stored: { generation: number; dataThrough: string | null } | null = null;
  const store: ImpactStore = {
    begin: async () => ++generation,
    dataRange: async () => ({ first_day: site.find((d) => d.fetched)?.date ?? null, last_day: [...site].reverse().find((d) => d.fetched)?.date ?? null }),
    updates: async () => updates,
    siteDays: async (_p, start, end) => site.filter((d) => d.date >= start && d.date <= end),
    evidence: async () => evidence,
    settings: async () => null,
    save: async (_p, payload) => {
      saved.push(payload);
      const through = (payload.assessments[0]?.data_through as string | null) ?? null;
      if (stored && (stored.generation > payload.generation || (stored.dataThrough && through && through < stored.dataThrough))) {
        return { stored: 0, stale: payload.assessments.length };
      }
      stored = { generation: payload.generation, dataThrough: through };
      return { stored: payload.assessments.length, stale: 0 };
    },
  };
  return { store, saved };
}

test('runImpact: assesses recent updates, stores windows and results, and is stale-safe', async () => {
  const before = (date: string) => date < CORE.start_date;
  const site = days('2025-08-01', '2026-11-20', (d) => ({ clicks: before(d) ? weekly(60)(d) : weekly(30)(d), impressions: weekly(2000)(d) }));
  const ongoing: UpdateRef = { ...CORE, id: '00000000-0000-4000-8000-0000000000d1', title: 'December core update', status: 'ongoing', start_date: '2026-11-01', end_date: null };
  const discover: UpdateRef = { ...CORE, id: '00000000-0000-4000-8000-0000000000e1', kind: 'discover_update', title: 'Discover', start_date: '2026-06-01', end_date: '2026-06-10' };
  const ancient: UpdateRef = { ...CORE, id: '00000000-0000-4000-8000-0000000000f1', title: 'Ancient', start_date: '2025-01-01', end_date: '2025-01-05' };
  const { store, saved } = memoryImpactStore(site, [ongoing, CORE, discover, ancient]);
  const summary = await runImpact(store, 'p', '2026-12-14');
  assert.equal(summary.assessed, 3, 'updates older than 16 months are not assessed');
  const byId = new Map(saved[0].assessments.map((a) => [a.update_id, a]));
  const core = byId.get(CORE.id)!;
  assert.equal(core.outcome, 'decline');
  assert.equal(core.stage, 'final');
  assert.equal(core.window_days, 28);
  assert.equal(core.baseline_start, '2026-09-03');
  assert.equal(core.post_end, '2026-11-07');
  const result = core.result as Record<string, unknown>;
  assert.equal((result.seasonality as { available: boolean }).available, true, 'a year of history: seasonality is checked');
  assert.ok((result.daily as unknown[]).length === 28 + 10 + 28, 'baseline, rollout and post days for the chart');
  assert.ok(((result.recovery as { items: unknown[] }).items).length > 0);
  assert.ok(((result.investigation as { items: unknown[] }).items).length > 0);
  assert.match(String(result.method), /equal windows/);
  assert.equal(byId.get(ongoing.id)!.outcome, 'pending');
  assert.equal(byId.get(ongoing.id)!.stage, 'preliminary');
  assert.equal(byId.get(discover.id)!.outcome, 'not_applicable');
  // A run that started earlier and finishes later changes nothing.
  const { store: raceStore } = memoryImpactStore(site, [CORE]);
  await runImpact(raceStore, 'p', '2026-12-14');
  const older = await runImpact({ ...raceStore, begin: async () => 0.5 as unknown as number }, 'p', '2026-12-14').catch((error) => error);
  assert.ok(older instanceof Error, 'a non-integer generation is refused before anything is stored');
});

test('runImpact: a project without Search Console data gets honest insufficient-data assessments', async () => {
  const { store, saved } = memoryImpactStore([], [CORE]);
  const summary = await runImpact(store, 'p', '2026-12-14');
  assert.equal(summary.dataThrough, null);
  assert.equal(saved[0].assessments[0].outcome, 'insufficient_data');
  assert.match(String(saved[0].assessments[0].detail), /No final Search Console data/);
});

test('seasonality: only a change in the same direction a year earlier counts as similar', () => {
  const evidence = parseImpactEvidence(evidenceDoc());
  const item = (clicks: number) => investigate({ update: CORE, outcome: 'decline', evidence, pages: [], segments: [], keywords: [], siteClicks: -0.4, overlaps: [],
    changeRatio: T.change_ratio, seasonality: { available: true, clicks_relative: clicks, impressions_relative: 0, baseline: W.baseline, post: W.post } })
    .find((entry) => entry.key === 'seasonality')!;
  assert.equal(item(-0.4).level, 'supported');
  assert.match(item(-0.4).title, /A similar change/);
  assert.equal(item(0.4).level, 'observed', 'a rise a year earlier does not make a decline seasonal');
  assert.match(item(0.4).title, /No similar change/);
});

test('audit findings: only those on pages with a material loss are linked; what the earlier audit could not check is not called new', () => {
  const onStable = { id: FINDING_ID, fingerprint: FINGERPRINT, run_id: RUN_NEW, rule_id: 'metadata.title.missing', severity: 'high', category: 'metadata',
    title: 'Missing title', page: 'https://s.test/d', page_key: KEY_B };
  const doc = evidenceDoc({ pages: [contributor('https://s.test/d', KEY_B, 'decline', 11, 10)], new_findings: [onStable] });
  const evidence = parseImpactEvidence(doc);
  const pages = markContributors(evidence.pages, T, 28);
  assert.deepEqual(findingsOnDecliningPages(evidence, pages), [], 'one lost click is not a lead');
  const run = (raw: Record<string, unknown>) => {
    const parsed = parseImpactEvidence(raw);
    return investigate({ update: CORE, outcome: 'decline', evidence: parsed, pages: markContributors(parsed.pages, T, 28), segments: [], keywords: [], siteClicks: -0.4,
      overlaps: [], changeRatio: T.change_ratio, seasonality: null });
  };
  assert.equal(run(doc).find((item) => item.key === 'audit-findings-other')?.level, 'observed');
  const audit = { ...(evidenceDoc().audit), new_total: 0, not_comparable: 7 };
  const unknown = run(evidenceDoc({ audit, new_findings: [] })).find((item) => item.category === 'technical')!;
  assert.equal(unknown.level, 'insufficient');
  assert.match(unknown.detail, /7 findings could not be compared.*not called new/);
  assert.equal(parseImpactEvidence(evidenceDoc({ audit: { ...audit, before: null } })).new_findings, null, 'no earlier audit of the same scope: no comparison');
});

test('landing pages: only queries with enough baseline clicks are compared', () => {
  const row = (clicks: number) => ({ query: 'q', key: KEY_A, before: { page: 'https://s.test/a', page_key: KEY_A, clicks }, after: { page: 'https://s.test/b', page_key: KEY_B, clicks: 3 } });
  const evidence = parseImpactEvidence(evidenceDoc({ landing_changes: [row(1), row(400)] }));
  assert.deepEqual(establishedLandingChanges(evidence, T, 28).map((entry) => entry.before.clicks), [400]);
});

test('rows: impression, CTR and position changes are marked too, with a lower position as an improvement', () => {
  const metrics = (clicks: number, impressions: number, position: number) => ({ clicks, impressions, ctr: clicks / impressions, position });
  const [row] = markContributors([{ side: 'decline', label: '/x', key: null, page_key: null, previous: metrics(400, 8000, 4), current: metrics(390, 3000, 9) }], T, 28);
  const of = (name: string) => row.changes.find((change) => change.metric === name)!;
  assert.deepEqual([of('clicks').material, row.material], [false, false]);
  assert.deepEqual([of('impressions').material, of('impressions').direction], [true, 'decline']);
  assert.deepEqual([of('position').material, of('position').direction, of('position').absolute, of('position').relative], [true, 'decline', 5, null]);
  assert.deepEqual([of('ctr').material, of('ctr').direction], [true, 'improvement']);
});

test('saved keywords and topics: marked like queries, topic groups add up their keywords with a weighted position', () => {
  const keyword = (name: string, group: string | null, before: number, after: number, position: number, impressions = 4000) => ({ keyword: name, key: KEY_A, topic_group: group,
    previous: { clicks: before, impressions, ctr: before / impressions, position }, current: { clicks: after, impressions, ctr: after / impressions, position } });
  const evidence = parseImpactEvidence(evidenceDoc({ keywords: [keyword('a', 'Pricing', 300, 100, 4), keyword('b', 'Pricing', 100, 50, 8, 12000), keyword('c', null, 5, 5, 3)] }));
  const keywords = markKeywords(evidence.keywords, T, 28);
  assert.deepEqual(keywords.map((row) => [row.keyword, row.material]), [['a', true], ['b', true], ['c', false]]);
  const topics = topicRows(evidence.keywords, T, 28);
  assert.equal(topics.length, 1, 'keywords without a topic form no topic');
  assert.deepEqual([topics[0].label, topics[0].previous.clicks, topics[0].current.clicks, topics[0].current.position, topics[0].side], ['Pricing', 400, 150, 7, 'decline']);
  const items = investigate({ update: CORE, outcome: 'decline', evidence, pages: [], segments: [], keywords, siteClicks: -0.4, overlaps: [], changeRatio: T.change_ratio, seasonality: null });
  assert.match(items.find((item) => item.key === 'saved-keywords')!.detail, /"a" \(Pricing\): clicks 300 to 100/);
});

test('runImpact: devices, countries, sections and keywords are stored marked', async () => {
  const site = days('2026-08-01', '2026-11-20', (d) => ({ clicks: d < CORE.start_date ? 60 : 30, impressions: 2000 }));
  const segment = contributor('MOBILE', 'MOBILE', 'decline', 900, 400, 30000, 30000);
  const { store, saved } = memoryImpactStore(site, [CORE], evidenceDoc({ devices: [segment], countries: [segment], sections: [{ ...segment, label: '/blog/' }],
    query_clicks: { previous: 1000, current: 500 } }) as never);
  await runImpact(store, 'p', '2026-12-14');
  const result = saved[0].assessments[0].result as { contributors: Record<string, { material: boolean; clicks_change: number }[]>; query_clicks: unknown };
  for (const name of ['devices', 'countries', 'sections']) assert.deepEqual([result.contributors[name][0].material, result.contributors[name][0].clicks_change], [true, -500], name);
  assert.deepEqual(result.query_clicks, { previous: 1000, current: 500 });
  assert.equal(saved[0].assessments[0].engine_version, 'impact-v2');
});
