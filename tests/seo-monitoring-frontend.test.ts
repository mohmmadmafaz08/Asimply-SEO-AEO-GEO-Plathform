import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventOutputSchema, taskSchema } from '../src/lib/api/aiSchemas.ts';
import { normalizeGroup, validGroup } from '../src/lib/api/monitoringApi.ts';
import { eventDetailSchema, eventListSchema, monitoringStatusSchema, type MonitoredKeyword, type PerformanceEvent } from '../src/lib/api/monitoringSchemas.ts';
import { customRange, daysBetween } from '../src/features/seo/dateRange.ts';
import { applySeoChange, parseSeoSearch, seoPath } from '../src/features/seo/seoParams.ts';
import { changeText, eventTitle, formatMetricValue } from '../src/features/seo/monitoring/format.ts';
import { targetOptions } from '../src/features/seo/monitoring/KeywordMonitoringEditor.tsx';
import { monitoringOverrides } from '../src/features/seo/monitoring/MonitoringSettings.tsx';
import { evidenceHref } from '../src/features/ai/links.ts';
import { sourceLink } from '../src/features/ai/plan/taskLinks.ts';
import { withLabels } from '../src/features/ai/components/Evidence.tsx';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const EVENT_ID = '33333333-3333-4333-8333-333333333333';
const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

const EVENT: PerformanceEvent = {
  id: EVENT_ID, scope: 'page', metric: 'clicks', direction: 'decline', subject_key: A, query: null, page: 'https://example.com/pricing',
  monitored: true, severity: 'high', severity_basis: 'High: a change of 62% (at least 50%).', status: 'new', condition: 'active',
  persistence: 'this_week', current_start: '2026-11-23', current_end: '2026-11-29', baseline_start: '2026-11-16', baseline_end: '2026-11-22',
  previous_value: 280, current_value: 105, absolute_change: -175, relative_change: -0.625, days_consistent: 7, data_as_of: '2026-11-29',
  occurrences: 1, rule_version: 'monitor-v1', first_detected_at: '2026-12-01T10:00:00Z', last_detected_at: '2026-12-01T10:00:00Z',
  cleared_at: null, status_changed_at: null,
};

test('URL state: monitoring tab, alert filter, event detail and a custom range are parsed and validated', () => {
  const search = parseSeoSearch(new URLSearchParams(`alerts=resolved&event=${EVENT_ID}&from=2026-10-01&to=2026-10-31`));
  assert.equal(search.alerts, 'resolved');
  assert.equal(search.event, EVENT_ID);
  assert.deepEqual([search.from, search.to], ['2026-10-01', '2026-10-31']);
  const bad = parseSeoSearch(new URLSearchParams('alerts=everything&event=nope&from=2026-10-31&to=2026-10-01'));
  assert.equal(bad.alerts, 'open', 'unknown alert views fall back to open');
  assert.equal(bad.event, null);
  assert.deepEqual([bad.from, bad.to], [null, null], 'a reversed range is ignored as a whole');
  assert.equal(parseSeoSearch(new URLSearchParams('from=2026-10-01')).from, null, 'a range needs both ends');
  assert.equal(applySeoChange(new URLSearchParams('alerts=ignored'), { alerts: 'open' }).toString(), '', 'the default view is not written');
  assert.equal(seoPath(PROJECT, 'monitoring', new URLSearchParams('from=2026-10-01&to=2026-10-31&alerts=all')),
    `/app/p/${PROJECT}/seo/monitoring?from=2026-10-01&to=2026-10-31`, 'the custom range travels between tabs; the alert filter does not');
});

test('custom range: ends at the last final day, compares with the equal period before, and is bounded', () => {
  assert.deepEqual(customRange('2026-11-01', '2026-11-30', true, '2026-12-10', 365),
    { start: '2026-11-01', end: '2026-11-30', compareStart: '2026-10-02', compareEnd: '2026-10-31' });
  assert.deepEqual(customRange('2026-12-01', '2026-12-31', false, '2026-12-10', 365),
    { start: '2026-12-01', end: '2026-12-10', compareStart: null, compareEnd: null }, 'never past the last collected final day');
  assert.equal(customRange('2026-12-11', '2026-12-20', true, '2026-12-10', 365), null, 'starts after the collected data');
  assert.equal(customRange('2025-01-01', '2026-12-10', true, '2026-12-10', 365), null, 'longer than the maximum');
  assert.equal(daysBetween('2026-11-01', '2026-11-30'), 30);
});

test('alert wording: measured values, signed change and a percentage only where it is meaningful; no cause', () => {
  assert.equal(eventTitle(EVENT), 'Clicks declined for https://example.com/pricing');
  assert.equal(changeText(EVENT), '280 → 105 · −175 (−62.5%)');
  const position = { ...EVENT, metric: 'position' as const, previous_value: 4.2, current_value: 7.5, absolute_change: 3.3, relative_change: 0.79 };
  assert.equal(eventTitle(position), 'Average position worsened for https://example.com/pricing', 'a higher position number is worse');
  assert.equal(changeText(position), '4.2 → 7.5 · +3.3', 'no percentage for position');
  const ctr = { ...EVENT, scope: 'site' as const, metric: 'ctr' as const, direction: 'improvement' as const, previous_value: 0.02, current_value: 0.031,
    absolute_change: 0.011, relative_change: 0.55 };
  assert.equal(eventTitle(ctr), 'CTR improved for the whole site');
  assert.equal(changeText(ctr), '2.0% → 3.1% · +1.10 pt (+55.0%)');
  assert.equal(formatMetricValue('clicks', null), '—', 'unavailable is never zero');
  assert.ok(!/because|caused|due to|algorithm|competitor/i.test(eventTitle(EVENT) + changeText(EVENT)));
});

test('monitoring thresholds: only valid values that differ from the default are sent; bounds are checked', () => {
  assert.deepEqual(monitoringOverrides({ change_ratio: '0.25', site_min_clicks: '40', position_change: '' }).overrides, { site_min_clicks: 40 });
  const { invalid } = monitoringOverrides({ change_ratio: '0.95', subject_min_clicks: '2.5', site_min_impressions: 'many' });
  assert.equal(invalid.length, 3);
});

test('keyword target options: current target, top landing page and monitored pages, without duplicates', () => {
  const keyword: MonitoredKeyword = { id: EVENT_ID, keyword: 'pricing', key_hash: A, source: 'manual', tags: [], topic_group: null,
    target_page_key: A, target_page: 'https://example.com/pricing', current: null, previous: null,
    top_page: { page: 'https://example.com/plans', page_key: B, clicks: 3, impressions: 40 }, alerts: 0 };
  const pages = [{ id: EVENT_ID, page_key: A, page: 'https://example.com/pricing', created_at: '2026-12-01T00:00:00Z', current: null, previous: null, alerts: 0 }];
  assert.deepEqual(targetOptions(keyword, pages).map((option) => option.key), [A, B]);
  assert.equal(normalizeGroup('  Pricing   pages '), 'Pricing pages');
  assert.ok(validGroup('Pricing pages'));
  assert.ok(!validGroup('<b>') && !validGroup('x'.repeat(61)) && !validGroup(''));
});

test('monitoring responses: status, alert list and alert detail parse; malformed evidence entries are dropped', () => {
  const status = monitoringStatusSchema.parse({
    settings: { enabled: true, frequency: 'daily', thresholds: {}, updated_at: null, is_default: true },
    connection: { status: 'active', last_sync_at: null, last_error_code: null },
    freshness: { last_final_day: '2026-12-10', expected_final_day: '2026-12-10', lag_days: 0, state: 'current' },
    schedule: { active: null, last_success_at: null, last_scheduled_at: null, next_due_at: null, latest_run: null, recent_scheduled: [] },
    evaluation: null, alerts: { new: 1, investigating: 0, open_high: 1, active: 1 },
  });
  assert.equal(status.schedule.active, false, 'an unknown schedule state is not active');
  const list = eventListSchema.parse({ counts: { new: 1, investigating: 0, resolved: 0, ignored: 0 }, items: [EVENT], total: 1, has_more: false,
    next_cursor: null, limit: 20, returned: 1 });
  assert.equal(list.items[0].id, EVENT_ID);
  const detail = eventDetailSchema.parse({ event: { ...EVENT, evidence: {
    rule: 'Clicks changed by at least 25%.', pages: [{ side: 'decline', label: '/x', key: A, page_key: A, current: { clicks: 1, impressions: 2, ctr: 0.5, position: 3 },
      previous: { clicks: 9, impressions: 20, ctr: 0.45, position: 2 } }, { side: 'sideways' }],
    steps: ['Check the title.'], website_changes: 'not a list',
  } }, history: [{ id: 1, kind: 'detected', from_status: null, to_status: 'new', note: null, task_id: null, created_at: '2026-12-01T10:00:00Z', actor: 'asimply' }] });
  assert.equal(detail.event.evidence.pages.length, 1, 'the malformed contributor is dropped');
  assert.deepEqual(detail.event.evidence.website_changes, []);
  assert.deepEqual(detail.event.evidence.steps, ['Check the title.']);
});

test('Action Plan and AI: performance-event tasks and event explanations parse and link back to the alert', () => {
  const task = taskSchema.parse({ id: EVENT_ID, source: 'performance_event', source_ref: EVENT_ID, title: 'Investigate', action: 'Steps', rationale: null,
    evidence: [], page_display: null, page_key_hex: null, priority: 'high', effort: 'low', horizon: 'now', dependencies: [], expected_outcome: null,
    verification_method: null, notes: null, status: 'suggested', completion_source: null, created_at: 'x', updated_at: 'x', status_changed_at: 'x' });
  assert.deepEqual(sourceLink(PROJECT, task), { text: 'Open the alert in SEO Intelligence', href: `/app/p/${PROJECT}/seo/monitoring?event=${EVENT_ID}` });
  assert.equal(evidenceHref(PROJECT, { kind: 'seo_event', id: EVENT_ID }), `/app/p/${PROJECT}/seo/monitoring?event=${EVENT_ID}`);
  const output = eventOutputSchema.parse({ what_happened: 'Clicks fell.', what_happened_refs: ['E1'], possible_explanations: [{ explanation: 'The title may match less.',
    how_to_check: 'Compare.', evidence: ['EW1'] }, { broken: true }], validation: { rejected: 1, removedSentences: 0, relabelled: 0 } });
  assert.equal(output.possible_explanations.length, 1);
  assert.equal(withLabels('See EC1 and E1.', [{ ref: 'EC1', type: 'event_contributor', label: 'query pricing (declined)', asOf: null, link: { kind: 'none' } }]),
    'See query pricing (declined) and E1.', 'two-letter event refs are replaced by their labels');
});
