import { z } from 'zod';

// Response shapes of the public.seo_* RPCs (security invoker, display columns only). Every metric that can be
// unavailable is nullable: null means "not fetched / not available", never zero.

const num = z.number();
const nullableNum = num.nullable();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const metricsSchema = z.object({ clicks: nullableNum, impressions: nullableNum, ctr: nullableNum, position: nullableNum });
export const previousMetricsSchema = metricsSchema.extend({ observed: z.boolean().optional() });
export const totalsSchema = z.object({
  start: date, end: date, days_in_range: num, days_fetched: num, days_with_data: num.optional(),
  clicks: nullableNum, impressions: nullableNum, ctr: nullableNum.optional(), position: nullableNum.optional(),
});
export const coverageSchema = z.object({ days_in_range: num, days_fetched: num, days_truncated: num });

export const intentSchema = z.enum(['informational', 'navigational', 'commercial', 'transactional', 'mixed', 'unknown']);
export const intentSignalSchema = z.object({ kind: z.string(), value: z.string(), suggests: z.string().optional() });
const savedRefSchema = z.object({ id: z.string().uuid(), tags: z.array(z.string()) }).nullable();

export const connectionStatusSchema = z.enum(['authorized', 'active', 'reauth_required', 'disconnected']);
export const searchTypeSchema = z.enum(['web', 'image', 'video', 'news']);

/** Evidence thresholds as stored (validated again on save); unknown keys are ignored by the UI. */
const thresholdRecordSchema = z.record(z.string(), num).nullable().optional().catch(null).transform((value) => value ?? {});

export const statusSchema = z.object({
  status: z.literal('ok'),
  connection: z.object({
    status: connectionStatusSchema, property_url: z.string().nullable(), property_type: z.enum(['domain', 'url_prefix']).nullable(),
    permission_level: z.string().nullable(), connected_at: z.string(), property_selected_at: z.string().nullable(),
    last_sync_at: z.string().nullable(), last_error_code: z.string().nullable(), last_error_at: z.string().nullable(),
    disconnected_at: z.string().nullable(),
  }).nullable(),
  sync: z.object({
    id: z.string().uuid(), status: z.enum(['queued', 'running', 'succeeded', 'failed']), trigger: z.enum(['initial', 'manual']),
    range_start: date.nullable(), range_end: date.nullable(), rows_written: num, requests_made: num, error_code: z.string().nullable(),
    error_message: z.string().nullable(), created_at: z.string(), finished_at: z.string().nullable(),
  }).nullable(),
  data: z.array(z.object({ search_type: searchTypeSchema, first_date: date, last_date: date, days_fetched: num })),
  insights: z.object({
    generated_at: z.string(), engine_version: z.string(), classifier_version: z.string(), extractor_version: z.string(),
    audit_run_id: z.string().uuid().nullable(), search_console_included: z.boolean(), period_start: date.nullable(),
    period_end: date.nullable(), compare_start: date.nullable(), compare_end: date.nullable(), recommendations_open: num, candidates: num,
    thresholds: thresholdRecordSchema,
  }).nullable(),
  settings: z.object({ thresholds: thresholdRecordSchema, updated_at: z.string() }).nullable().optional().transform((value) => value ?? null),
  inspections: z.object({ total: num, by_verdict: z.record(z.string(), num), last_inspected_at: z.string().nullable() }).nullable().optional()
    .transform((value) => value ?? null),
  audit: z.object({ run_id: z.string().uuid(), scope: z.string(), finished_at: z.string().nullable(), pages: num }).nullable(),
});

export const performanceSchema = z.object({
  status: z.literal('ok'), search_type: searchTypeSchema, current: totalsSchema, previous: totalsSchema.nullable(),
  series: z.array(z.object({
    offset: num, date, fetched: z.boolean(), clicks: nullableNum, impressions: nullableNum, position: nullableNum,
    previous_date: date.nullable(), previous_fetched: z.boolean().nullable(), previous_clicks: nullableNum,
    previous_impressions: nullableNum, previous_position: nullableNum,
  })),
});

const listFields = { total: num, has_more: z.boolean(), next_cursor: z.string().nullable(), limit: num, returned: num };

export const rowItemSchema = z.object({
  key: z.string(), key_hash: z.string(), days: num, current: metricsSchema, previous: previousMetricsSchema.nullable(),
  intent: intentSchema.nullable(), intent_signals: z.array(intentSignalSchema).nullable(), saved: savedRefSchema,
  page_key: z.string().nullable(), audit_page: z.object({ id: z.string().uuid(), title: z.string().nullable() }).nullable(),
});
export const rowsSchema = z.object({
  status: z.literal('ok'), dimension: z.enum(['query', 'page', 'country', 'device']), coverage: coverageSchema,
  previous_coverage: coverageSchema.nullable(), property: totalsSchema, items: z.array(rowItemSchema), ...listFields,
});

const recommendationRefSchema = z.object({ id: z.string().uuid(), type: z.string(), priority: z.enum(['high', 'medium', 'low']), title: z.string() });

export const queryDetailSchema = z.object({
  status: z.literal('ok'), query: z.string(), key_hash: z.string(), current: metricsSchema.nullable(), previous: metricsSchema.nullable(),
  series: z.array(z.object({ date, clicks: num, impressions: num, position: nullableNum })),
  coverage: coverageSchema, pages_coverage: coverageSchema,
  pages: z.array(z.object({ url: z.string(), page_key: z.string(), current: metricsSchema,
    audit_page: z.object({ id: z.string().uuid(), title: z.string().nullable() }).nullable() })),
  intent: z.object({ intent: intentSchema, signals: z.array(intentSignalSchema), classifier_version: z.string(), classified_at: z.string() }).nullable(),
  saved: savedRefSchema, recommendations: z.array(recommendationRefSchema),
});

export const pageSourceSchema = z.enum(['both', 'search_console', 'audit']);
export const pageItemSchema = z.object({
  page_key: z.string(), url: z.string(), source: pageSourceSchema, current: metricsSchema.nullable(), previous: previousMetricsSchema.nullable(),
  audit: z.object({ page_id: z.string().uuid(), title: z.string().nullable(), http_status: num.nullable(), indexability: z.string().nullable(),
    findings: num.nullable() }).nullable(),
  opportunities: num,
});
export const pagesSchema = z.object({
  status: z.literal('ok'), by_source: z.object({ both: num, search_console: num, audit: num }), audit_run_id: z.string().uuid().nullable(),
  coverage: coverageSchema, items: z.array(pageItemSchema), ...listFields,
});

const headingSchema = z.object({ level: num, text: z.string() }).passthrough();
export const inspectionSchema = z.object({
  url: z.string().nullable(), property_url: z.string(), verdict: z.string().nullable(), coverage_state: z.string().nullable(),
  indexing_state: z.string().nullable(), robots_txt_state: z.string().nullable(), page_fetch_state: z.string().nullable(),
  crawled_as: z.string().nullable(), last_crawl_time: z.string().nullable(), google_canonical: z.string().nullable(),
  user_canonical: z.string().nullable(), canonical_match: z.boolean().nullable(), inspected_at: z.string(),
  last_error_code: z.string().nullable(), last_error_at: z.string().nullable(),
});
export const pageDetailSchema = z.object({
  status: z.literal('ok'), page_key: z.string(), url: z.string(), source: pageSourceSchema, current: metricsSchema.nullable(),
  previous: metricsSchema.nullable(), coverage: coverageSchema,
  series: z.array(z.object({ date, clicks: num, impressions: num, position: nullableNum })),
  queries: z.array(z.object({ query: z.string(), key_hash: z.string(), current: metricsSchema })),
  audit: z.object({
    run_id: z.string().uuid(), page_id: z.string().uuid(), url: z.string(), title: z.string().nullable(), meta_description: z.string().nullable(),
    http_status: num.nullable(), fetch_status: z.string(), indexability: z.string().nullable(), indexability_reasons: z.array(z.string()).nullable(),
    canonical_kind: z.string().nullable(), h1_count: num.nullable(), word_count: num.nullable(), depth: num.nullable(),
    headings: z.array(headingSchema).nullable().catch(null),
    findings: z.array(z.object({ id: z.string().uuid(), rule_id: z.string(), title: z.string(), severity: z.string(), category: z.string() })),
    candidates: z.array(z.object({ phrase: z.string(), relevance: z.string() })),
  }).nullable(),
  // Google URL Inspection (Google-reported, stored per page for the current property); separate from the audit.
  inspection: inspectionSchema.nullable().optional().transform((value) => value ?? null),
  recommendations: z.array(recommendationRefSchema),
});

export const relevanceSchema = z.enum(['business_match', 'repeated_theme', 'single_page']);
export const candidateSchema = z.object({
  phrase: z.string(), phrase_hash: z.string(), page_count: num,
  occurrences: z.object({ title: num, description: num, h1: num, subheading: num }), business_terms: z.array(z.string()),
  relevance: relevanceSchema, run_id: z.string().uuid(), extractor_version: z.string(), intent: intentSchema,
  intent_signals: z.array(intentSignalSchema), observed_in_search_console: z.boolean(), saved: savedRefSchema,
});
export const candidatesSchema = z.object({ status: z.literal('ok'), items: z.array(candidateSchema), ...listFields });

export const keywordIdeaSchema = z.object({
  phrase: z.string(), phrase_hash: z.string(), cluster: z.string(), kind: z.enum(['service', 'service_location', 'service_audience']),
  coverage: z.enum(['covered', 'partial', 'none']), missing_terms: z.array(z.string()), ideas_version: z.string(),
  page: z.object({ url: z.string().nullable(), page_key: z.string().nullable(), title: z.string().nullable() }).nullable(),
  intent: intentSchema, intent_signals: z.array(intentSignalSchema), observed_in_search_console: z.boolean(), saved: savedRefSchema,
});
export const keywordIdeasSchema = z.object({ status: z.literal('ok'), items: z.array(keywordIdeaSchema).max(100) });

export const savedSourceSchema = z.enum(['search_console', 'content', 'manual', 'competitor']);
export type SavedSource = z.infer<typeof savedSourceSchema>;
export const savedKeywordSchema = z.object({
  id: z.string().uuid(), keyword: z.string(), key_hash: z.string(), source: savedSourceSchema, tags: z.array(z.string()), created_at: z.string(),
  current: metricsSchema.nullable(), previous: metricsSchema.nullable(), observed_in_range: z.boolean(), intent: intentSchema,
  intent_signals: z.array(intentSignalSchema),
});
export const savedKeywordsSchema = z.object({ status: z.literal('ok'), tags: z.array(z.string()), items: z.array(savedKeywordSchema), ...listFields });

export const recommendationTypeSchema = z.enum(['low_ctr', 'near_first_page', 'declining_performance', 'metadata_alignment',
  'possible_overlap', 'weak_metadata', 'technical_issue_with_demand', 'intent_mismatch', 'topic_coverage', 'emerging_query', 'declining_query',
  'content_gap', 'internal_link', 'indexing_conflict']);
export const recommendationSourceSchema = z.enum(['search_console', 'website_audit', 'business_context', 'intent_inference', 'content_candidates',
  'url_inspection', 'site_links']);
export const effortSchema = z.enum(['low', 'medium', 'high']);
const relatedSchema = z.object({ type: z.string(), title: z.string(), relation: z.enum(['merged', 'same_page']) });
export const prioritySchema = z.enum(['high', 'medium', 'low']);
export const recommendationSchema = z.object({
  id: z.string().uuid(), fingerprint: z.string(), type: recommendationTypeSchema, engine_version: z.string(),
  status: z.enum(['open', 'no_longer_detected']), priority: prioritySchema, priority_basis: z.string(),
  subject_kind: z.enum(['query', 'page', 'query_page', 'topic']), subject_query: z.string().nullable(), subject_topic: z.string().nullable(),
  subject_page: z.string().nullable(), page_key: z.string().nullable(), audit_page_id: z.string().uuid().nullable(), title: z.string(),
  explanation: z.string(), next_action: z.string(), limitations: z.array(z.string()), evidence: z.record(z.string(), z.unknown()),
  sources: z.array(recommendationSourceSchema), period_start: date.nullable(), period_end: date.nullable(), compare_start: date.nullable(),
  compare_end: date.nullable(), first_detected_at: z.string(), last_detected_at: z.string(),
  // seo-v1 rows have no effort or validation (null); related is always a list.
  effort: effortSchema.nullable().optional().transform((value) => value ?? null),
  validation: z.string().nullable().optional().transform((value) => value ?? null),
  related: z.array(relatedSchema).nullable().optional().transform((value) => value ?? []),
});
export const recommendationListSchema = z.object({
  status: z.literal('ok'),
  counts: z.object({ by_type: z.record(z.string(), num), by_priority: z.record(z.string(), num) }),
  insights: z.object({ generated_at: z.string(), engine_version: z.string(), search_console_included: z.boolean(),
    audit_run_id: z.string().uuid().nullable(), period_start: date.nullable(), period_end: date.nullable(), compare_start: date.nullable(),
    compare_end: date.nullable() }).nullable(),
  items: z.array(recommendationSchema), ...listFields,
});
export const recommendationDetailSchema = z.object({ status: z.literal('ok'), recommendation: recommendationSchema });

export const changeKindSchema = z.enum(['gains', 'losses', 'new', 'lost']);
export const changesSchema = z.object({
  status: z.literal('ok'), dimension: z.enum(['query', 'page']), kind: changeKindSchema, min_impressions: num,
  coverage: coverageSchema, previous_coverage: coverageSchema, comparable: z.boolean(), property: totalsSchema, property_previous: totalsSchema,
  row_sums: z.object({ current_clicks: num, current_impressions: num, previous_clicks: num, previous_impressions: num }),
  counts: z.object({ gains: num, losses: num, new: num, lost: num, unchanged: num }),
  items: z.array(z.object({ key: z.string(), key_hash: z.string().nullable(), page_key: z.string().nullable(), kind: z.string(),
    current: metricsSchema.nullable(), previous: metricsSchema.nullable() })),
  ...listFields,
});

export type SeoStatus = z.infer<typeof statusSchema>;
export type SeoChanges = z.infer<typeof changesSchema>;
export type ChangeKind = z.infer<typeof changeKindSchema>;
export type SeoInspection = z.infer<typeof inspectionSchema>;
export type Effort = z.infer<typeof effortSchema>;
export type SeoPerformance = z.infer<typeof performanceSchema>;
export type SeoRows = z.infer<typeof rowsSchema>;
export type SeoRowItem = z.infer<typeof rowItemSchema>;
export type SeoQueryDetail = z.infer<typeof queryDetailSchema>;
export type SeoPages = z.infer<typeof pagesSchema>;
export type SeoPageItem = z.infer<typeof pageItemSchema>;
export type SeoPageDetail = z.infer<typeof pageDetailSchema>;
export type SeoCandidates = z.infer<typeof candidatesSchema>;
export type SeoCandidate = z.infer<typeof candidateSchema>;
export type SeoKeywordIdeas = z.infer<typeof keywordIdeasSchema>;
export type SeoKeywordIdea = z.infer<typeof keywordIdeaSchema>;
export type SeoSavedKeywords = z.infer<typeof savedKeywordsSchema>;
export type SeoSavedKeyword = z.infer<typeof savedKeywordSchema>;
export type SeoRecommendation = z.infer<typeof recommendationSchema>;
export type SeoRecommendationList = z.infer<typeof recommendationListSchema>;
export type SeoMetrics = z.infer<typeof metricsSchema>;
export type SeoPreviousMetrics = z.infer<typeof previousMetricsSchema>;
export type SeoCoverage = z.infer<typeof coverageSchema>;
export type SeoTotals = z.infer<typeof totalsSchema>;
export type Intent = z.infer<typeof intentSchema>;
export type IntentSignal = z.infer<typeof intentSignalSchema>;
export type SearchType = z.infer<typeof searchTypeSchema>;
export type RecommendationType = z.infer<typeof recommendationTypeSchema>;
export type RecommendationSource = z.infer<typeof recommendationSourceSchema>;
export type Priority = z.infer<typeof prioritySchema>;
export type PageSource = z.infer<typeof pageSourceSchema>;
export type Relevance = z.infer<typeof relevanceSchema>;
