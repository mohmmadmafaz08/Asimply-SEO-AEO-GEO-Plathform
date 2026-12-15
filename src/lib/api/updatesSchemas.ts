import { z } from 'zod';

// Algorithm updates (M8): public.seo_search_updates and public.seo_search_update. The assessment result is the masked
// display copy (result_display); every nested list is parsed leniently (a malformed entry is dropped, never trusted).

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const nullableNumber = z.number().nullable().catch(null);
const nullableText = z.string().nullable().catch(null);
const list = <T extends z.ZodTypeAny>(item: T) => z.array(z.unknown()).nullable().catch([]).transform((values) =>
  (values ?? []).flatMap((value) => {
    const parsed = item.safeParse(value);
    return parsed.success ? [parsed.data as z.output<T>] : [];
  }));

export const UPDATE_KINDS = ['core_update', 'spam_update', 'ranking_update', 'discover_update', 'crawling_incident', 'indexing_incident',
  'serving_incident', 'other_incident'] as const;
export type UpdateKind = (typeof UPDATE_KINDS)[number];
export const OUTCOMES = ['decline', 'improvement', 'no_material_change', 'mixed', 'insufficient_data', 'pending', 'not_applicable'] as const;
export type Outcome = (typeof OUTCOMES)[number];

const change = z.object({ previous: nullableNumber, current: nullableNumber, absolute: nullableNumber, relative: nullableNumber });
export type MetricChange = z.infer<typeof change>;
const headline = z.object({ clicks: change, impressions: change, ctr: change, position: change }).partial().nullable().catch(null);

const assessmentSummary = z.object({
  outcome: z.enum(OUTCOMES), stage: z.enum(['final', 'early', 'preliminary', 'none']), detail: nullableText, assessed_at: z.string(),
  engine_version: z.string(), update_revision: z.number(), data_through: nullableText, window_days: nullableNumber, headline,
});

const updateBase = {
  id: z.string().uuid(), kind: z.enum(UPDATE_KINDS), title: z.string(), status: z.enum(['ongoing', 'completed']),
  severity: nullableText, start_date: date, end_date: date.nullable(), started_at: z.string(), ended_at: nullableText,
  source_url: z.string(), docs_url: nullableText, revision: z.number(), revised_at: nullableText, last_seen_at: z.string(),
};

export const updateListSchema = z.object({
  status: z.literal('ok'),
  sync: z.object({ last_attempt_at: nullableText, last_success_at: nullableText, last_status: nullableText, last_error_code: nullableText,
    items_seen: z.number().catch(0), inserted: z.number().catch(0), revised: z.number().catch(0) }).nullable().catch(null),
  data_range: z.object({ first_day: nullableText, last_day: nullableText }).nullable().catch(null),
  updates: list(z.object({ ...updateBase, assessment: assessmentSummary.nullable().catch(null) })),
});
export type UpdateList = z.infer<typeof updateListSchema>;
export type UpdateListItem = UpdateList['updates'][number];

const metrics = z.object({ clicks: nullableNumber, impressions: nullableNumber, ctr: nullableNumber, position: nullableNumber });
const METRIC_NAMES = ['clicks', 'impressions', 'ctr', 'position'] as const;
const rowChange = z.object({ metric: z.enum(METRIC_NAMES), absolute: nullableNumber, relative: nullableNumber,
  direction: z.enum(['decline', 'improvement']).nullable().catch(null), material: z.boolean().catch(false) });
export type RowChange = z.infer<typeof rowChange>;
/** changes is absent in assessments stored before impact-v2. */
const contributor = z.object({ side: z.enum(['decline', 'improvement']), label: nullableText, key: nullableText, page_key: nullableText,
  current: metrics, previous: metrics, material: z.boolean().catch(false), clicks_change: nullableNumber.default(null),
  clicks_relative: nullableNumber.default(null), changes: list(rowChange).default([]) });
export type Contributor = z.infer<typeof contributor>;
const window = z.object({ start: date, end: date });

export const LEVELS = ['observed', 'supported', 'possible', 'insufficient'] as const;
export type Level = (typeof LEVELS)[number];
const investigationItem = z.object({ key: z.string(), category: z.string(), level: z.enum(LEVELS), title: z.string(), detail: z.string(),
  source: z.string(), relevance: z.string(), limitations: z.string(),
  pages: list(z.object({ page: nullableText, page_key: nullableText })).optional() });
export type InvestigationItem = z.infer<typeof investigationItem>;

export const GROUPS = ['immediate', 'short_term', 'monitoring'] as const;
const recoveryItem = z.object({ key: z.string(), group: z.enum(GROUPS), title: z.string(), problem: z.string(), page: nullableText,
  page_key: nullableText, query: nullableText, evidence: z.array(z.string()).catch([]), action: z.string(),
  priority: z.enum(['high', 'medium', 'low']), priority_rationale: z.string(), effort: z.enum(['low', 'medium', 'high']),
  dependencies: z.array(z.string()).catch([]), verification: z.string(), limitations: z.string(),
  action_types: z.array(z.enum(['set_seo_title', 'set_meta_description'])).catch([]) });
export type RecoveryItem = z.infer<typeof recoveryItem>;

const metricResult = z.object({ metric: z.string(), previous: nullableNumber, current: nullableNumber, absolute: nullableNumber,
  relative: nullableNumber, direction: nullableText, eligible: z.boolean().catch(false), material: z.boolean().catch(false),
  daysConsistent: nullableNumber, daysRequired: nullableNumber });
export type MetricResult = z.infer<typeof metricResult>;

const dailyPoint = z.object({ date, phase: z.enum(['baseline', 'rollout', 'between', 'post']), clicks: nullableNumber, impressions: nullableNumber,
  ctr: nullableNumber, position: nullableNumber });
export type DailyPoint = z.infer<typeof dailyPoint>;

const resultSchema = z.object({
  headline, preliminary: z.boolean().catch(false), unavailable_days: z.number().catch(0),
  metrics: list(metricResult), daily: list(dailyPoint),
  rollout: z.object({ start: date, end: date, days_with_data: z.number(), clicks_per_day: nullableNumber, impressions_per_day: nullableNumber,
    baseline_clicks_per_day: nullableNumber, baseline_impressions_per_day: nullableNumber }).nullable().catch(null),
  contributors: z.object({ pages: list(contributor), queries: list(contributor), devices: list(contributor), countries: list(contributor),
    sections: list(contributor).default([]), topics: list(contributor).default([]) })
    .catch({ pages: [], queries: [], devices: [], countries: [], sections: [], topics: [] }),
  keywords: list(contributor.extend({ side: z.enum(['decline', 'improvement']).catch('improvement'), label: nullableText.default(null),
    page_key: nullableText.default(null), material: z.boolean().catch(false).default(false), keyword: z.string(), topic_group: nullableText })),
  query_clicks: z.object({ previous: z.number(), current: z.number() }).nullable().catch(null),
  coverage: z.record(z.string(), z.object({ days_in_range: z.number(), days_fetched: z.number(), days_truncated: z.number() }).nullable().catch(null))
    .nullable().catch(null),
  overlapping: list(z.object({ id: z.string().uuid(), kind: z.string(), title: z.string(), during: z.array(z.string()).catch([]) })),
  seasonality: z.object({ available: z.boolean(), clicks_relative: nullableNumber, impressions_relative: nullableNumber, baseline: window, post: window })
    .nullable().catch(null),
  progress: z.object({ window, days: z.number(), comparison: headline, note: z.string() }).nullable().catch(null),
  investigation: z.object({ items: list(investigationItem) }).catch({ items: [] }),
  recovery: z.object({ items: list(recoveryItem) }).catch({ items: [] }),
  method: z.string().catch(''),
  limitations: z.array(z.string()).catch([]),
}).partial();
export type AssessmentResult = z.infer<typeof resultSchema>;

export const updateDetailSchema = z.object({
    status: z.literal('ok'),
    update: z.object({ ...updateBase, summary: nullableText, posts: list(z.object({ at: z.string(), status: nullableText, text: z.string() })),
      status_impact: nullableText, products: z.array(z.string()).catch([]), first_seen_at: z.string() }),
    revisions: list(z.object({ revision: z.number(), changed: z.array(z.string()).catch([]), recorded_at: z.string() })),
    assessment: z.object({ engine_version: z.string(), update_revision: z.number(), outcome: z.enum(OUTCOMES),
      stage: z.enum(['final', 'early', 'preliminary', 'none']), detail: nullableText, data_through: nullableText, baseline_start: nullableText,
      baseline_end: nullableText, rollout_start: z.string(), rollout_end: nullableText, post_start: nullableText, post_end: nullableText,
      window_days: nullableNumber, result: resultSchema.catch({}), assessed_at: z.string() }).nullable().catch(null),
    recovery: list(z.object({ key: z.string(), status: z.enum(['open', 'dismissed', 'task_created']), action_override: nullableText, note: nullableText,
      task_id: nullableText, updated_at: z.string() })),
    overlapping: list(z.object({ id: z.string().uuid(), kind: z.string(), title: z.string(), start_date: date, end_date: date.nullable(), status: z.string() })),
    alerts: list(z.object({ id: z.string().uuid(), scope: z.string(), metric: z.string(), direction: z.string(), severity: z.string(), status: z.string(),
      condition: nullableText, query: nullableText, page: nullableText, first_detected_at: z.string(), current_start: z.string(), current_end: z.string() })),
    audits: list(z.object({ id: z.string().uuid(), scope: nullableText, status: z.string(), finished_at: nullableText, findings_count: nullableNumber })),
});
export type UpdateDetail = z.infer<typeof updateDetailSchema>;
export type RecoveryDecision = UpdateDetail['recovery'][number];
