import { z } from 'zod';
import { coverageSchema, metricsSchema } from './seoSchemas';

// Responses of the M7 monitoring reads (public.seo_monitoring_status, seo_events, seo_event, seo_monitored). Members see
// display values only: masked page addresses, no raw evidence, no actor identities.

const num = z.number();
const nullableNum = z.number().nullable();
const nullableText = z.string().nullable();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hex = z.string().regex(/^[0-9a-f]{64}$/);
/** Lists of evidence entries: a malformed entry is dropped, never shown half-parsed. */
const lenient = <T extends z.ZodTypeAny>(item: T) => z.array(z.unknown()).nullable().optional().catch([]).transform((values) =>
  (values ?? []).flatMap((value) => {
    const parsed = item.safeParse(value);
    return parsed.success ? [parsed.data as z.output<T>] : [];
  }));

export const FREQUENCIES = ['daily', 'every_3_days', 'weekly'] as const;
export type Frequency = (typeof FREQUENCIES)[number];
export const EVENT_STATUSES = ['new', 'investigating', 'resolved', 'ignored'] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];
export type EventMetric = 'clicks' | 'impressions' | 'ctr' | 'position';

const runSchema = z.object({ status: z.string(), created_at: z.string(), finished_at: nullableText, error_code: nullableText,
  rows_written: nullableNum.optional() });

export const monitoringStatusSchema = z.object({
  settings: z.object({ enabled: z.boolean(), frequency: z.enum(FREQUENCIES), thresholds: z.record(z.string(), num).catch({}),
    updated_at: nullableText, is_default: z.boolean() }),
  connection: z.object({ status: z.string(), last_sync_at: nullableText, last_error_code: nullableText }).nullable(),
  freshness: z.object({ last_final_day: date.nullable(), expected_final_day: date, lag_days: nullableNum,
    state: z.enum(['none', 'current', 'delayed']) }),
  schedule: z.object({ active: z.boolean().nullable().transform((value) => value === true), last_success_at: nullableText,
    last_scheduled_at: nullableText, next_due_at: nullableText, latest_run: runSchema.extend({ trigger: z.string() }).nullable(),
    recent_scheduled: z.array(runSchema) }),
  evaluation: z.object({ rule_version: z.string(), evaluated_at: z.string(),
    outcome: z.enum(['evaluated', 'insufficient_history', 'incomplete_data', 'no_data']), detail: z.string(), data_through: date.nullable(),
    current_start: date.nullable(), current_end: date.nullable(), baseline_start: date.nullable(), baseline_end: date.nullable(),
    subjects_evaluated: num, events_opened: num, events_updated: num, events_cleared: num,
    thresholds: z.record(z.string(), num).catch({}) }).nullable(),
  alerts: z.object({ new: num, investigating: num, open_high: num, active: num }),
});
export type MonitoringStatus = z.infer<typeof monitoringStatusSchema>;

export const eventItemSchema = z.object({
  id: z.string().uuid(), scope: z.enum(['site', 'page', 'query']), metric: z.enum(['clicks', 'impressions', 'ctr', 'position']),
  direction: z.enum(['decline', 'improvement']), subject_key: hex.nullable(), query: nullableText, page: nullableText, monitored: z.boolean(),
  severity: z.enum(['high', 'medium', 'low']), severity_basis: z.string(), status: z.enum(EVENT_STATUSES), condition: z.enum(['active', 'cleared']),
  persistence: z.enum(['this_week', 'sustained_28_days']), current_start: date, current_end: date, baseline_start: date, baseline_end: date,
  previous_value: num, current_value: num, absolute_change: num, relative_change: nullableNum, days_consistent: num, data_as_of: date,
  occurrences: num, rule_version: z.string(), first_detected_at: z.string(), last_detected_at: z.string(), cleared_at: nullableText,
  status_changed_at: nullableText,
});
export type PerformanceEvent = z.infer<typeof eventItemSchema>;

const counts = z.object({ new: num, investigating: num, resolved: num, ignored: num });
export const eventListSchema = z.object({
  counts, items: z.array(eventItemSchema), total: num, has_more: z.boolean(), next_cursor: nullableText,
});
export type EventList = z.infer<typeof eventListSchema>;

const sideMetrics = z.object({ clicks: nullableNum, impressions: nullableNum, ctr: nullableNum, position: nullableNum });
export const contributorSchema = z.object({ side: z.enum(['decline', 'improvement']), label: nullableText, key: nullableText,
  page_key: nullableText, current: sideMetrics, previous: sideMetrics });
export type Contributor = z.infer<typeof contributorSchema>;
const dayValue = z.object({ date, value: nullableNum });

export const eventEvidenceSchema = z.object({
  rule: nullableText.optional().default(null),
  baseline: nullableText.optional().default(null),
  daily: z.object({ current: z.array(dayValue), baseline: z.array(dayValue) }).nullable().optional().catch(null).default(null),
  sustained: z.object({ previous: nullableNum.optional(), current: nullableNum.optional(), current_start: date, current_end: date,
    baseline_start: date, baseline_end: date, holds: z.boolean() }).passthrough().nullable().optional().catch(null).default(null),
  pages: lenient(contributorSchema),
  queries: lenient(contributorSchema),
  devices: lenient(contributorSchema),
  countries: lenient(contributorSchema),
  inspections: lenient(z.object({ page: nullableText, page_key: nullableText, verdict: nullableText, coverage_state: nullableText,
    indexing_state: nullableText, inspected_at: nullableText })),
  findings: lenient(z.object({ id: z.string().uuid(), run_id: z.string().uuid(), severity: nullableText, title: nullableText, page: nullableText })),
  website_changes: lenient(z.object({ task_id: z.string().uuid(), title: nullableText, action_type: nullableText, event: nullableText,
    page: nullableText, at: nullableText })),
  steps: z.array(z.string()).catch([]).default([]),
  notes: z.array(z.string()).catch([]).default([]),
}).catch({ rule: null, baseline: null, daily: null, sustained: null, pages: [], queries: [], devices: [], countries: [], inspections: [],
  findings: [], website_changes: [], steps: [], notes: [] });
export type EventEvidence = z.infer<typeof eventEvidenceSchema>;

export const eventHistorySchema = z.object({ id: num, kind: z.enum(['detected', 'cleared', 'redetected', 'status', 'task_created']),
  from_status: nullableText, to_status: nullableText, note: nullableText, task_id: nullableText, created_at: z.string(),
  actor: z.enum(['asimply', 'you', 'member']) });
export type EventHistoryEntry = z.infer<typeof eventHistorySchema>;

export const eventDetailSchema = z.object({
  event: eventItemSchema.extend({ evidence: eventEvidenceSchema }),
  history: z.array(eventHistorySchema),
});
export type EventDetail = z.infer<typeof eventDetailSchema>;

export const monitoredKeywordSchema = z.object({
  id: z.string().uuid(), keyword: z.string(), key_hash: hex, source: z.string(), tags: z.array(z.string()).catch([]), topic_group: nullableText,
  target_page_key: hex.nullable(), target_page: nullableText, current: metricsSchema.nullable(), previous: metricsSchema.nullable(),
  top_page: z.object({ page: nullableText, page_key: hex.nullable(), clicks: nullableNum, impressions: nullableNum }).nullable(), alerts: num,
});
export type MonitoredKeyword = z.infer<typeof monitoredKeywordSchema>;

export const monitoredPageSchema = z.object({ id: z.string().uuid(), page_key: hex, page: nullableText, created_at: z.string(),
  current: metricsSchema.nullable(), previous: metricsSchema.nullable(), alerts: num });
export type MonitoredPage = z.infer<typeof monitoredPageSchema>;

export const monitoredSchema = z.object({
  coverage: z.object({ query: coverageSchema.nullable(), page: coverageSchema.nullable() }),
  keywords: z.array(monitoredKeywordSchema), groups: z.array(z.string()), pages: z.array(monitoredPageSchema),
});
export type Monitored = z.infer<typeof monitoredSchema>;
