// Synthetic answers for the M7 monitoring reads (public.seo_monitoring_status, seo_events, seo_event, seo_monitored), used
// only by the signed-in browser specs through seo-fixtures.ts. Test-only: never imported by app code.

import type { SeoScenario } from './seo-fixtures';

type Args = Record<string, unknown>;

const LAST_FINAL = '2026-12-03';
const EVENT_ID = '00000000-0000-4000-8000-000000000951';
const TASK_ID = '00000000-0000-4000-8000-000000000952';
const PAGE = 'https://shop.example/running-shoes';
const PAGE_KEY = 'a'.repeat(64);
const DAYS = ['2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03'];
const BASE_DAYS = ['2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26'];
const metrics = (clicks: number, impressions: number, position: number) => ({ clicks, impressions, ctr: clicks / impressions, position });

const EVENT = {
  id: EVENT_ID, scope: 'page', metric: 'clicks', direction: 'decline', subject_key: PAGE_KEY, query: null, page: PAGE, monitored: true,
  severity: 'high', severity_basis: 'Clicks declined. High: a change of 52% (at least 50%).', status: 'new', condition: 'active',
  persistence: 'sustained_28_days', current_start: DAYS[0], current_end: DAYS[6], baseline_start: BASE_DAYS[0], baseline_end: BASE_DAYS[6],
  previous_value: 210, current_value: 101, absolute_change: -109, relative_change: -0.519, days_consistent: 6, data_as_of: LAST_FINAL,
  occurrences: 1, rule_version: 'monitor-v1', first_detected_at: '2026-12-05T06:00:00Z', last_detected_at: '2026-12-05T06:00:00Z',
  cleared_at: null, status_changed_at: null,
};
const QUERY_EVENT = { ...EVENT, id: '00000000-0000-4000-8000-000000000953', scope: 'query', subject_key: 'b'.repeat(64), query: 'running shoes',
  page: null, monitored: false, metric: 'position', severity: 'medium', severity_basis: 'Average position worsened by 2.4 (at least 2).',
  persistence: 'this_week', previous_value: 4.1, current_value: 6.5, absolute_change: 2.4, relative_change: null, days_consistent: 5 };

const EVIDENCE = {
  rule: 'Clicks changed by at least 25% and at least 5 clicks against the previous 7 days, on at least 5 of 7 days compared with the same weekday.',
  baseline: `The baseline is ${BASE_DAYS[0]} to ${BASE_DAYS[6]}: the 7 days immediately before, covering the same weekdays.`,
  daily: { current: DAYS.map((date, index) => ({ date, value: 12 + index })), baseline: BASE_DAYS.map((date, index) => ({ date, value: 28 + index })) },
  sustained: { previous: 880, current: 520, current_start: '2026-11-06', current_end: LAST_FINAL, baseline_start: '2026-10-09', baseline_end: '2026-11-05', holds: true },
  pages: [],
  queries: [{ side: 'decline', label: 'running shoes', key: 'b'.repeat(64), page_key: null, current: metrics(60, 2100, 6.5), previous: metrics(150, 2300, 4.1) }],
  devices: [{ side: 'decline', label: 'MOBILE', key: 'MOBILE', page_key: null, current: metrics(55, 1800, 6.1), previous: metrics(130, 1900, 4.0) }],
  countries: [],
  inspections: [{ page: PAGE, page_key: PAGE_KEY, verdict: 'PASS', coverage_state: 'Submitted and indexed', indexing_state: 'INDEXING_ALLOWED', inspected_at: '2026-12-04T08:00:00Z' }],
  findings: [],
  website_changes: [{ task_id: TASK_ID, title: 'Set the SEO title of the running shoes page', action_type: 'set_seo_title', event: 'verified', page: PAGE, at: '2026-11-26T10:00:00Z' }],
  steps: ['Review the website changes Asimply recorded in this period and check whether their timing matches the change.',
    'Check the SEO title and meta description of this page against the queries it appears for.'],
  notes: ['Search Console clicks are clicks from Google Search results, not website sessions or visits.'],
};

function status(scenario: SeoScenario) {
  const evaluated = scenario === 'connected' || scenario === 'unseen';
  const alerts = scenario === 'connected';
  const connection = scenario === 'disconnected' || scenario === 'not_configured' ? null
    : { status: scenario === 'reauth' ? 'reauth_required' : 'active', last_sync_at: '2026-12-05T05:00:00Z', last_error_code: scenario === 'reauth' ? 'GOOGLE_AUTH_REVOKED' : null };
  return {
    settings: { enabled: true, frequency: 'daily', thresholds: {}, updated_at: null, is_default: true },
    connection,
    freshness: evaluated ? { last_final_day: LAST_FINAL, expected_final_day: LAST_FINAL, lag_days: 0, state: 'current' }
      : { last_final_day: null, expected_final_day: LAST_FINAL, lag_days: null, state: 'none' },
    schedule: { active: connection?.status === 'active', last_success_at: '2026-12-05T05:00:00Z', last_scheduled_at: '2026-12-05T05:00:00Z', next_due_at: '2026-12-06T05:00:00Z',
      latest_run: { status: 'succeeded', trigger: 'scheduled', created_at: '2026-12-05T05:00:00Z', finished_at: '2026-12-05T05:01:00Z', error_code: null, rows_written: 420 },
      recent_scheduled: [] },
    evaluation: evaluated ? { rule_version: 'monitor-v1', evaluated_at: '2026-12-05T06:00:00Z', outcome: 'evaluated',
      detail: `${DAYS[0]} to ${DAYS[6]} compared with the same weekdays a week earlier.`, data_through: LAST_FINAL,
      current_start: DAYS[0], current_end: DAYS[6], baseline_start: BASE_DAYS[0], baseline_end: BASE_DAYS[6],
      subjects_evaluated: 12, events_opened: alerts ? 2 : 0, events_updated: 0, events_cleared: 0, thresholds: {} } : null,
    alerts: alerts ? { new: 2, investigating: 0, open_high: 1, active: 2 } : { new: 0, investigating: 0, open_high: 0, active: 0 },
  };
}

function events(scenario: SeoScenario) {
  const items = scenario === 'connected' ? [EVENT, QUERY_EVENT] : [];
  return { counts: { new: items.length, investigating: 0, resolved: 0, ignored: 0 }, items, total: items.length, has_more: false, next_cursor: null };
}

function event(args: Args) {
  const found = [EVENT, QUERY_EVENT].find((item) => item.id === args.p_event_id);
  if (!found) return null;
  return { event: { ...found, evidence: EVIDENCE }, history: [{ id: 1, kind: 'detected', from_status: null, to_status: 'new', note: null, task_id: null,
    created_at: found.first_detected_at, actor: 'asimply' }] };
}

function monitored() {
  const coverage = { days_in_range: 28, days_fetched: 28, days_truncated: 0 };
  return {
    coverage: { query: coverage, page: coverage },
    keywords: [{ id: '00000000-0000-4000-8000-000000000961', keyword: 'running shoes', key_hash: 'b'.repeat(64), source: 'search_console', tags: [],
      topic_group: 'Running', target_page_key: PAGE_KEY, target_page: PAGE, current: metrics(60, 2100, 6.5), previous: metrics(150, 2300, 4.1),
      top_page: { page: PAGE, page_key: PAGE_KEY, clicks: 60, impressions: 2100 }, alerts: 1 }],
    groups: ['Running'],
    pages: [{ id: '00000000-0000-4000-8000-000000000962', page_key: PAGE_KEY, page: PAGE, created_at: '2026-11-01T00:00:00Z',
      current: metrics(101, 3400, 5.2), previous: metrics(210, 3600, 3.9), alerts: 1 }],
  };
}

/** The answer for one monitoring read, or undefined when fn is not a monitoring read. */
export function monitoringRpc(fn: string, args: Args, scenario: SeoScenario): unknown {
  switch (fn) {
    case 'seo_monitoring_status': return status(scenario);
    case 'seo_events': return events(scenario);
    case 'seo_event': return event(args);
    case 'seo_monitored': return monitored();
    default: return undefined;
  }
}
