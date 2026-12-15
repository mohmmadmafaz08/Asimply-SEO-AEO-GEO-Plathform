import { z } from 'zod';
import { intentSchema } from './seoSchemas';

// Responses of the M9 competitor reads (public.competitor_*). Members see masked page addresses and short quotes from
// public pages. No traffic, ranking, volume or authority of a competitor exists in any of these shapes.

const num = z.number();
const nullableText = z.string().nullable();
/** A malformed entry is dropped, never shown half-parsed. */
const lenient = <T extends z.ZodTypeAny>(item: T) => z.array(z.unknown()).nullable().optional().catch([]).transform((values) =>
  (values ?? []).flatMap((value) => {
    const parsed = item.safeParse(value);
    return parsed.success ? [parsed.data as z.output<T>] : [];
  }));

export const RELEVANCES = ['high', 'medium', 'low', 'unknown'] as const;
export type CompetitorRelevance = (typeof RELEVANCES)[number];
export const FREQUENCIES = ['off', 'weekly', 'monthly'] as const;
export type CompetitorFrequency = (typeof FREQUENCIES)[number];
const relevance = z.enum(RELEVANCES);
const level = z.enum(['high', 'medium', 'low']);

export const competitorSchema = z.object({
  id: z.string().uuid(), domain: z.string(), name: nullableText, source: z.enum(['business_context', 'manual']), relevance, note: nullableText,
  created_at: z.string(), analyses: num,
  last: z.object({ crawled_at: z.string(), usable: z.boolean(), pages_read: num, stop_reason: z.string() }).nullable(), new_changes: num,
});
export type Competitor = z.infer<typeof competitorSchema>;

export const competitorRunSchema = z.object({
  id: z.string().uuid(), trigger: z.enum(['manual', 'scheduled']), status: z.enum(['queued', 'running', 'succeeded', 'partial', 'failed']),
  sites_total: num, sites_read: num, sites_reused: num, sites_failed: num, error_code: nullableText, created_at: z.string(), finished_at: nullableText,
});
export type CompetitorRun = z.infer<typeof competitorRunSchema>;

export const competitorOverviewSchema = z.object({
  competitors: z.array(competitorSchema), suggested: z.array(z.string()).nullable().transform((value) => value ?? []), has_business_context: z.boolean(),
  frequency: z.enum(FREQUENCIES), runs: lenient(competitorRunSchema),
  report: z.object({ generated_at: z.string(), engine_version: z.string() }).nullable(), new_changes: num,
  opportunities: z.object({ open: num, high: num, task_created: num }),
});
export type CompetitorOverview = z.infer<typeof competitorOverviewSchema>;

/** A short quote from one public page: where it was read, never a copy of the page. competitor_id is null for the own website. */
export const quoteSchema = z.object({ competitor_id: nullableText, domain: z.string(), text: z.string(), where: z.string(), url: z.string().nullable() });
export type Quote = z.infer<typeof quoteSchema>;

export const TOPIC_STATES = ['dedicated', 'mentioned', 'not_found', 'uncertain'] as const;
const topicState = z.enum(TOPIC_STATES);
export type TopicState = z.infer<typeof topicState>;
const cellSchema = z.object({ id: z.string(), state: topicState, quotes: lenient(quoteSchema) });
export type TopicCell = z.infer<typeof cellSchema>;
const topicSchema = z.object({ key: z.string(), label: z.string(), kind: z.enum(['offering', 'related', 'other']), relevance: z.string(), own: cellSchema,
  competitors: lenient(cellSchema) });
export type Topic = z.infer<typeof topicSchema>;
const questionSchema = z.object({ key: z.string(), question: z.string(), offering: nullableText, kind: z.enum(['offering', 'decision', 'other']),
  own: z.enum(['answered', 'not_found', 'uncertain']), asked_by: lenient(quoteSchema) });
export type QuestionTopic = z.infer<typeof questionSchema>;

export const competitiveKeywordSchema = z.object({ phrase: z.string(), cluster: z.string(), intent: intentSchema.catch('unknown'),
  kind: z.enum(['service', 'service_location', 'question', 'topic']), evidence: lenient(quoteSchema), coverage: topicState, target_page: nullableText,
  in_search_console: z.boolean(), saved: z.boolean() });
export type CompetitiveKeyword = z.infer<typeof competitiveKeywordSchema>;

const siteSchema = z.object({ id: z.string(), domain: z.string(), name: z.string(), own: z.boolean(), relevance, crawled_at: nullableText, last_failed: z.boolean(),
  pages_inspected: num, pages_not_read: num, pages_listed: num.nullable(), list_complete: z.boolean(), stop_reason: nullableText });
export type ReportSite = z.infer<typeof siteSchema>;

const positioningSchema = z.object({
  id: z.string(), statements: lenient(quoteSchema), value_propositions: lenient(quoteSchema), services: lenient(quoteSchema), audiences: lenient(quoteSchema),
  industries: lenient(quoteSchema), locations: lenient(z.object({ name: z.string(), target: z.boolean(), source: quoteSchema })),
  trust: lenient(quoteSchema.extend({ kind: z.string() })), questions: num.catch(0), structured_data: lenient(z.object({ type: z.string(), pages: num })),
  page_kinds: lenient(z.object({ kind: z.string(), pages: num })), inferred: lenient(z.object({ label: z.string(), value: z.string(), rule: z.string() })),
});
export type Positioning = z.infer<typeof positioningSchema>;

const technicalCell = z.union([z.object({ met: num, of: num }), z.object({ text: z.string() })]).nullable();
export type TechnicalCell = z.infer<typeof technicalCell>;
const technicalSchema = z.object({ key: z.string(), label: z.string(), note: z.string(), cells: lenient(z.object({ id: z.string(), cell: technicalCell })) });
export type TechnicalRow = z.infer<typeof technicalSchema>;

export const OPPORTUNITY_GROUPS = ['content', 'positioning', 'technical', 'differentiation'] as const;
export type OpportunityGroup = (typeof OPPORTUNITY_GROUPS)[number];
export const opportunitySchema = z.object({
  key: z.string().regex(/^[a-z0-9_:.-]{1,120}$/), type: z.string(), group: z.enum(OPPORTUNITY_GROUPS),
  basis: z.enum(['observed_gap', 'uncertain_gap', 'improvement', 'strength']), title: z.string(), opportunity: z.string(), topic: nullableText,
  evidence: lenient(quoteSchema), own_evidence: lenient(quoteSchema), project_page: nullableText, page_key: nullableText,
  relevance: level, relevance_reason: z.string(), action: z.string(), priority: level, priority_rationale: z.string(), effort: level, verification: z.string(),
  limitations: z.string(), action_types: z.array(z.enum(['set_seo_title', 'set_meta_description'])).catch([]),
  status: z.enum(['open', 'dismissed', 'task_created']), detected: z.boolean(), action_override: nullableText, note: nullableText, task_id: nullableText,
  first_detected_at: z.string(), last_detected_at: z.string(),
});
export type CompetitorOpportunity = z.infer<typeof opportunitySchema>;

const resultSchema = z.object({
  engine_version: z.string(), generated_at: z.string(), has_business_context: z.boolean(),
  own_coverage: z.object({ level: z.enum(['complete', 'partial', 'none']), detail: z.string() }),
  sites: lenient(siteSchema), topics: lenient(topicSchema), questions: lenient(questionSchema), positioning: lenient(positioningSchema),
  technical: lenient(technicalSchema), keywords: lenient(competitiveKeywordSchema), limitations: z.array(z.string()).catch([]),
});
export type CompetitorReport = z.infer<typeof resultSchema>;
export const competitorReportSchema = z.object({ report: resultSchema.nullable(), opportunities: lenient(opportunitySchema) });
export type CompetitorReportData = z.infer<typeof competitorReportSchema>;

const comparisonSchema = z.object({ comparable: z.boolean(), reason: nullableText, compared: num, not_reassessed: num, newly_inspected: num }).nullable().catch(null);
const inspectedPageSchema = z.object({ url: z.string(), kind: z.string(), outcome: z.string(), title: nullableText, h1: nullableText, http_status: num.nullable().optional(),
  error_code: nullableText.optional() });
export type InspectedPage = z.infer<typeof inspectedPageSchema>;
export const competitorSiteSchema = z.object({
  history: lenient(z.object({ run_id: z.string(), crawled_at: z.string(), usable: z.boolean(), pages_read: num, stop_reason: z.string(), comparison: comparisonSchema })),
  latest: z.object({ crawled_at: z.string(), stop_reason: z.string(), robots: z.object({ status: z.string(), error_code: nullableText.optional() }).nullable().catch(null),
    sitemap: z.object({ files_fetched: num, candidates: num, listed_complete: z.boolean() }).nullable().catch(null), pages: lenient(inspectedPageSchema) }).nullable(),
});
export type CompetitorSite = z.infer<typeof competitorSiteSchema>;

export const CHANGE_STATUSES = ['new', 'reviewed'] as const;
const changeSchema = z.object({ id: z.string().uuid(), competitor_id: z.string().uuid().optional(), domain: z.string(), kind: z.string(),
  status: z.enum(CHANGE_STATUSES).optional(), summary: z.string(), before: nullableText.optional().default(null), after: nullableText.optional().default(null),
  page_url: nullableText.optional().default(null), observed_from: z.string(), observed_to: z.string() });
export type CompetitorChange = z.infer<typeof changeSchema>;
export const competitorChangeListSchema = z.object({ total: num, changes: lenient(changeSchema) });
export type CompetitorChangeList = z.infer<typeof competitorChangeListSchema>;
export const competitorContextSchema = z.object({ competitors: num, analyses: num, changes: lenient(changeSchema) });
export type CompetitorContextData = z.infer<typeof competitorContextSchema>;
