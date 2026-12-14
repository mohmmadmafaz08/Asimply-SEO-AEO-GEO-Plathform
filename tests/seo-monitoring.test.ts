import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Detection, evaluateMonitoring, fingerprint } from '../supabase/functions/_shared/seo/monitoring/evaluate.ts';
import { investigationSteps } from '../supabase/functions/_shared/seo/monitoring/steps.ts';
import type { MonitoringInputs, Subject } from '../supabase/functions/_shared/seo/monitoring/inputs.ts';
import { checkMetric, consistentDays, severityOf } from '../supabase/functions/_shared/seo/monitoring/rules.ts';
import { type MonitoringStore, runMonitoring, type StorePayload } from '../supabase/functions/_shared/seo/monitoring/run.ts';
import { siteSeries, totals, windows } from '../supabase/functions/_shared/seo/monitoring/series.ts';
import { DEFAULT_MONITORING_THRESHOLDS as T, MAX_EVENTS_PER_EVALUATION, resolveMonitoringThresholds }
  from '../supabase/functions/_shared/seo/monitoring/thresholds.ts';
import { addDays } from '../supabase/functions/_shared/seo/sync/plan.ts';
import { runGscSync, type SyncDeps } from '../supabase/functions/_shared/seo/sync/worker.ts';

const END = '2026-11-29'; // a Sunday
const W = windows(END);

/** 56 site days ending at END; value(i) for i = 0 (oldest) .. 55 (END). null = not fetched. */
function site(value: (i: number, date: string) => { clicks: number; impressions: number; position?: number } | null) {
  return Array.from({ length: 56 }, (_, i) => {
    const date = addDays(END, i - 55);
    const v = value(i, date);
    return v ? { date, fetched: true, clicks: v.clicks, impressions: v.impressions, position: v.position ?? 5 }
      : { date, fetched: false, clicks: null, impressions: null, position: null };
  });
}
const coverage = (truncated: (date: string) => boolean = () => false) =>
  Array.from({ length: 56 }, (_, i) => ({ date: addDays(END, i - 55), truncated: truncated(addDays(END, i - 55)) }));
const inputs = (siteDays: MonitoringInputs['site'], subjects: Subject[] = [], truncated?: (date: string) => boolean): MonitoringInputs => ({
  settings: null, site: siteDays, coverage: { query: coverage(truncated), page: coverage(truncated) }, subjects,
});
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
const lastWeek = (i: number) => i >= 49;
const stable = site((_, date) => ({ clicks: weekday(date) === 0 ? 20 : 40, impressions: 1000 }));

test('new site: no data, too little history, and zero traffic are reported honestly, never as changes', async () => {
  const none = await evaluateMonitoring(inputs(site(() => null)), null, T);
  assert.equal(none.outcome, 'no_data');
  const young = await evaluateMonitoring(inputs(site((i) => (i >= 50 ? { clicks: 3, impressions: 40 } : null))), END, T);
  assert.equal(young.outcome, 'insufficient_history');
  assert.match(young.detail, /14 days/);
  const quiet = await evaluateMonitoring(inputs(site(() => ({ clicks: 0, impressions: 0 }))), END, T);
  assert.equal(quiet.outcome, 'evaluated');
  assert.equal(quiet.detections.length, 0);
  assert.match(quiet.detail, /no impressions in either week/);
});

test('stable site with a weekly pattern: nothing is detected', async () => {
  const result = await evaluateMonitoring(inputs(stable), END, T);
  assert.equal(result.outcome, 'evaluated');
  assert.deepEqual(result.detections, []);
  assert.equal(result.evaluated.length, 8, 'four metrics times two directions evaluated for the site');
});

test('sustained decline: detected with values, consistency, 28-day persistence and severity', async () => {
  // Clicks fall from 40/day to 15/day in the last 28 days (impressions stable): CTR falls with them.
  const data = site((i) => ({ clicks: i >= 28 ? 15 : 40, impressions: 1000 }));
  const notYet = await evaluateMonitoring(inputs(data), END, T);
  assert.equal(notYet.detections.length, 0, 'flat for the last 4 weeks: the week-on-week comparison shows no change');
  const decline = site((i) => ({ clicks: lastWeek(i) ? 15 : 40, impressions: 1000 }));
  const result = await evaluateMonitoring(inputs(decline), END, T);
  const clicks = result.detections.find((d) => d.metric === 'clicks')!;
  assert.equal(clicks.direction, 'decline');
  assert.equal(clicks.previous, 280);
  assert.equal(clicks.current, 105);
  assert.equal(clicks.absolute, -175);
  assert.equal(clicks.relative, -0.625);
  assert.equal(clicks.daysConsistent, 7);
  assert.equal(clicks.severity, 'high');
  assert.equal(clicks.persistence, 'this_week', 'one week of decline is not sustained over 28 days');
  const ctr = result.detections.find((d) => d.metric === 'ctr')!;
  assert.equal(ctr.previous, 0.04);
  assert.equal(ctr.current, 0.015, 'CTR is clicks divided by impressions of the period, not an average of daily CTRs');
  assert.equal(result.detections.some((d) => d.metric === 'impressions'), false, 'impressions did not change');
  // A longer decline: the last 3 weeks are lower than the 4 weeks before.
  const long = site((i) => ({ clicks: i >= 49 ? 10 : i >= 35 ? 25 : 40, impressions: 1000 }));
  const sustained = (await evaluateMonitoring(inputs(long), END, T)).detections.find((d) => d.metric === 'clicks')!;
  assert.equal(sustained.persistence, 'sustained_28_days');
  assert.ok(sustained.sustained && sustained.sustained.current < sustained.sustained.previous);
});

test('improvement is detected as its own direction', async () => {
  const data = site((i) => ({ clicks: lastWeek(i) ? 70 : 40, impressions: lastWeek(i) ? 1600 : 1000, position: lastWeek(i) ? 4 : 8 }));
  const result = await evaluateMonitoring(inputs(data), END, T);
  const byMetric = Object.fromEntries(result.detections.map((d) => [d.metric, d]));
  assert.equal(byMetric.clicks.direction, 'improvement');
  assert.equal(byMetric.impressions.direction, 'improvement');
  assert.equal(byMetric.position.direction, 'improvement', 'a lower position number is better');
  assert.equal(byMetric.position.relative, null, 'no percentage for average position');
  assert.equal(byMetric.position.absolute, -4);
});

test('low volume fluctuation and isolated spikes are not events', async () => {
  const small = site((i) => ({ clicks: lastWeek(i) ? 1 : 2, impressions: 30 }));
  assert.equal((await evaluateMonitoring(inputs(small), END, T)).detections.length, 0, 'below the minimum volume');
  // One very bad day (Sunday) drops the week by 30%, but only 1 of 7 days moved.
  const isolated = site((i, date) => ({ clicks: lastWeek(i) && weekday(date) === 0 ? 0 : i >= 49 ? 40 : 40, impressions: 1000 }));
  const big = site((i) => ({ clicks: 40, impressions: 1000 }));
  assert.equal((await evaluateMonitoring(inputs(big), END, T)).detections.length, 0);
  const result = await evaluateMonitoring(inputs(isolated), END, { ...T, change_ratio: 0.1 });
  assert.equal(result.detections.some((d) => d.metric === 'clicks'), false, 'an isolated day is not a persistent change');
  const series = siteSeries(isolated);
  assert.equal(consistentDays(series, W.current, 'clicks', 'decline'), 1);
});

test('missing days and incomplete periods are never treated as zero', async () => {
  const gap = site((i) => (i === 52 ? null : { clicks: lastWeek(i) ? 10 : 40, impressions: 1000 }));
  const result = await evaluateMonitoring(inputs(gap), END, T);
  assert.equal(result.outcome, 'incomplete_data');
  assert.equal(result.detections.length, 0);
  assert.equal(result.evaluated.length, 0, 'nothing evaluated, so no active event is cleared');
  assert.match(result.detail, /never counted as zero/);
  assert.equal(totals(siteSeries(gap), W.current), null);
});

test('zero denominators: CTR and position need impressions; percentages need a baseline', () => {
  const zero = siteSeries(site(() => ({ clicks: 0, impressions: 0 })));
  assert.deepEqual(checkMetric(zero, W, 'ctr', { clicks: 1, impressions: 1 }, T), { evaluable: true, change: null });
  assert.deepEqual(checkMetric(zero, W, 'position', { clicks: 1, impressions: 1 }, T), { evaluable: true, change: null });
  const fromZero = siteSeries(site((i) => ({ clicks: lastWeek(i) ? 30 : 0, impressions: lastWeek(i) ? 500 : 0 })));
  assert.equal(checkMetric(fromZero, W, 'clicks', { clicks: 20, impressions: 200 }, T).change, null,
    'growth from nothing is not reported as an infinite percentage');
});

test('severity: magnitude and persistence, with the basis explained', () => {
  assert.equal(severityOf('clicks', -60, -0.6, false, T).severity, 'high');
  assert.equal(severityOf('clicks', -40, -0.4, true, T).severity, 'high');
  assert.equal(severityOf('clicks', -40, -0.4, false, T).severity, 'medium');
  assert.equal(severityOf('clicks', -30, -0.3, true, T).severity, 'medium');
  const low = severityOf('clicks', -30, -0.3, false, T);
  assert.equal(low.severity, 'low');
  assert.match(low.basis, /30%/);
  assert.equal(severityOf('position', 6, null, false, T).severity, 'high');
  assert.equal(severityOf('position', 4, null, false, T).severity, 'medium');
});

test('pages and queries: complete untruncated coverage required; missing rows on fetched days are zero', async () => {
  const pageDays = (clicks: (i: number) => number) => Array.from({ length: 56 }, (_, i) => ({ date: addDays(END, i - 55),
    clicks: clicks(i), impressions: 400, position: 6 })).filter((day) => day.clicks > 0);
  const page: Subject = { scope: 'page', key: 'a'.repeat(64), monitored: true, query: null, page: 'https://m.example/pricing',
    days: pageDays((i) => (lastWeek(i) ? 0 : 6)) };
  const result = await evaluateMonitoring(inputs(stable, [page]), END, T);
  const lost = result.detections.find((d) => d.scope === 'page' && d.metric === 'clicks')!;
  assert.equal(lost.current, 0, 'the page had no rows on fetched days: zero clicks');
  assert.equal(lost.monitored, true);
  assert.equal(lost.subjectPage, 'https://m.example/pricing');
  const truncated = await evaluateMonitoring(inputs(stable, [page], (date) => date === END), END, T);
  assert.equal(truncated.detections.some((d) => d.scope === 'page'), false, 'a truncated day may be missing rows: not evaluated');
  const invalid: Subject = { ...page, page: 'not a url' };
  assert.equal((await evaluateMonitoring(inputs(stable, [invalid]), END, T)).subjectsEvaluated, 1, 'only the site');
});

test('fingerprints are stable per subject, metric and direction; the cap keeps site events first', async () => {
  assert.equal(await fingerprint('site', null, 'clicks', 'decline'), await fingerprint('site', null, 'clicks', 'decline'));
  assert.notEqual(await fingerprint('site', null, 'clicks', 'decline'), await fingerprint('site', null, 'clicks', 'improvement'));
  assert.match(await fingerprint('page', 'b'.repeat(64), 'ctr', 'decline'), /^[0-9a-f]{64}$/);
  const decline = site((i) => ({ clicks: lastWeek(i) ? 10 : 40, impressions: 1000 }));
  const subjects: Subject[] = Array.from({ length: 30 }, (_, n) => ({ scope: 'query', key: n.toString(16).padStart(64, '0'), monitored: false,
    query: `query ${n}`, page: null, days: Array.from({ length: 56 }, (_, i) => ({ date: addDays(END, i - 55), clicks: lastWeek(i) ? 1 : 8,
      impressions: lastWeek(i) ? 50 : 300, position: lastWeek(i) ? 12 : 4 })) }));
  const result = await evaluateMonitoring(inputs(decline, subjects), END, T);
  assert.equal(result.detections.length, MAX_EVENTS_PER_EVALUATION);
  assert.equal(result.detections[0].scope, 'site');
  const kept = new Set(result.detections.map((d) => d.fingerprint));
  const allSubjectFingerprints = await Promise.all(subjects.flatMap((s) => (['clicks', 'impressions', 'ctr', 'position'] as const)
    .map((metric) => fingerprint('query', s.key, metric, 'decline'))));
  const dropped = allSubjectFingerprints.filter((value) => !kept.has(value));
  assert.ok(dropped.length > 0);
  assert.ok(dropped.every((value) => !result.evaluated.includes(value)), 'events over the cap are not cleared');
});

test('investigation steps: worded for the scope (a query is checked through its pages) and never name a cause', () => {
  const steps = (scope: Detection['scope'], metric: Detection['metric']) =>
    investigationSteps({ scope, metric, direction: 'decline', persistence: 'this_week' } as Detection, { website_changes: [{}] });
  assert.ok(steps('query', 'ctr').includes('Check the SEO title and meta description of the pages that appear for this query against this query.'));
  assert.ok(steps('page', 'ctr').includes('Check the SEO title and meta description of this page against the queries it appears for.'));
  assert.ok(steps('site', 'ctr').includes('Check the SEO title and meta description of the most affected pages against the queries they appear for.'));
  assert.ok(steps('page', 'position').includes('Inspect this page with Google URL Inspection to confirm it is indexed and fetchable.'));
  assert.ok(steps('query', 'impressions').includes('Inspect the pages that appear for this query with Google URL Inspection to confirm they are indexed and fetchable.'));
  for (const scope of ['site', 'page', 'query'] as const) {
    for (const step of steps(scope, 'clicks')) assert.doesNotMatch(step, /because|caused|due to|algorithm|competitor/i);
  }
});

test('thresholds: bounded overrides, invalid ones ignored', () => {
  assert.equal(resolveMonitoringThresholds({ change_ratio: 0.4 }).change_ratio, 0.4);
  assert.deepEqual(resolveMonitoringThresholds({ change_ratio: 5 }), { ...T });
  assert.deepEqual(resolveMonitoringThresholds({ unknown: 1 }), { ...T });
  const strict = { ...T, change_ratio: 0.7 };
  const decline = siteSeries(site((i) => ({ clicks: lastWeek(i) ? 20 : 40, impressions: 1000 })));
  assert.ok(checkMetric(decline, W, 'clicks', { clicks: 20, impressions: 200 }, T).change);
  assert.equal(checkMetric(decline, W, 'clicks', { clicks: 20, impressions: 200 }, strict).change, null);
});

function memoryStore(siteDays: MonitoringInputs['site'], end: string | null) {
  const saved: StorePayload[] = [];
  let generation = 0;
  const store: MonitoringStore = {
    begin: async () => ++generation,
    lastFinalDay: async () => end,
    inputs: async () => ({ settings: { enabled: true, frequency: 'daily', thresholds: {} }, site: siteDays, coverage: {}, subjects: [] }),
    investigation: async () => ({ pages: [], queries: [], website_changes: [] }),
    save: async (_, payload) => {
      saved.push(payload);
      return { opened: payload.detected.length, updated: 0, cleared: 0 };
    },
  };
  return { store, saved };
}

test('run: stores the state, detections with evidence (baseline, rule, notes) and the evaluated fingerprints', async () => {
  const { store, saved } = memoryStore(site((i) => ({ clicks: lastWeek(i) ? 10 : 40, impressions: 1000 })), END);
  const summary = await runMonitoring(store, 'p');
  assert.equal(summary.outcome, 'evaluated');
  const payload = saved[0];
  assert.equal(payload.state.rule_version, 'monitor-v1');
  assert.equal(payload.state.current_start, '2026-11-23');
  assert.equal(payload.state.baseline_end, '2026-11-22');
  const event = payload.detected.find((d) => d.metric === 'clicks')!;
  const evidence = event.evidence as Record<string, unknown>;
  assert.match(String(evidence.baseline), /same weekdays/);
  assert.match(String(evidence.rule), /at least 25%/);
  assert.ok((evidence.notes as string[]).some((note) => /not website sessions/.test(note)));
  assert.deepEqual(evidence.website_changes, []);
  assert.equal(event.data_as_of, END);
  const { store: empty, saved: none } = memoryStore([], null);
  assert.equal((await runMonitoring(empty, 'p')).outcome, 'no_data');
  assert.equal(none[0].detected.length, 0);
});

test('run: the generation is taken before the inputs load, so an earlier evaluation that finishes last is stale', async () => {
  const { store, saved } = memoryStore(site((i) => ({ clicks: lastWeek(i) ? 10 : 40, impressions: 1000 })), END);
  const order: string[] = [];
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let loads = 0;
  const inputs = store.inputs.bind(store);
  let stored = 0;
  const racing: MonitoringStore = {
    ...store,
    begin: async (id) => { const g = await store.begin(id); order.push(`begin ${g}`); return g; },
    // The first evaluation is held while loading its inputs until the second has been stored.
    inputs: async (id, end) => { if (++loads === 1) await held; return inputs(id, end); },
    // As seo_store_monitoring: a generation older than the stored one changes nothing.
    save: async (id, payload) => {
      if (payload.generation < stored) return { opened: 0, updated: 0, cleared: 0, stale: true };
      stored = payload.generation;
      order.push(`stored ${payload.generation}`);
      return store.save(id, payload);
    },
  };
  const first = runMonitoring(racing, 'p');
  await new Promise((resolve) => setImmediate(resolve));
  const second = await runMonitoring(racing, 'p');
  release();
  const late = await first;
  assert.deepEqual(order, ['begin 1', 'begin 2', 'stored 2']);
  assert.equal(second.stale, false);
  assert.equal(late.stale, true, 'the evaluation that started first and finished last is reported stale');
  assert.deepEqual([late.opened, late.updated, late.cleared], [0, 0, 0]);
  assert.deepEqual(saved.map((payload) => payload.generation), [2], 'only the newer result reached the store');
});

test('sync worker: monitoring runs after a successful synchronization and its failure does not fail the sync', async () => {
  const calls: string[] = [];
  const deps = {
    store: { loadRun: async () => ({ id: 'r', projectId: 'p', connectionId: 'c', status: 'queued' }), lastFetchedDay: async () => '2026-12-05',
      markRunning: async () => undefined, succeed: async () => { calls.push('succeed'); } },
    http: { fetch: async () => new Response('{}'), sleep: async () => undefined }, config: null, importKey: async () => ({}) as CryptoKey,
    now: () => Date.parse('2026-12-06T12:00:00Z'), nonRetriable: (error: Error) => error,
    evaluateMonitoring: async () => { calls.push('monitoring'); throw new Error('boom'); },
  } as unknown as SyncDeps;
  const summary = await runGscSync({ runId: 'r' }, { run: (_id, fn) => fn() }, deps);
  assert.deepEqual(calls, ['succeed', 'monitoring']);
  assert.equal(summary.monitoring, 'failed');
});
