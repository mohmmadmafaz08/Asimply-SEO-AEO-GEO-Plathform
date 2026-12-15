import { z } from 'zod';

// Responses of the seo-ai Edge Function. AI output is validated on the server; it is parsed again here before display.

const text = z.string().max(4000);
const refs = z.array(z.string().max(40)).max(20).catch([]);
const list = <T extends z.ZodTypeAny>(item: T) => z.array(z.unknown()).catch([]).transform((values) =>
  values.flatMap((value) => {
    const parsed = item.safeParse(value);
    return parsed.success ? [parsed.data as z.output<T>] : [];
  }));

export const aiAvailabilitySchema = z.union([
  z.object({ status: z.literal('ready'), provider: z.string(), model: z.string(), tier: z.string() }),
  z.object({ status: z.enum(['disabled', 'not_configured', 'blocked']), code: z.string(), reason: z.string() }),
]);

export const aiStatusSchema = z.object({
  availability: aiAvailabilitySchema,
  projectAuthorized: z.boolean().nullable(),
  projectVerified: z.boolean(),
  usage: z.object({ usedProject: z.number(), projectLimit: z.number(), usedOrg: z.number(), orgLimit: z.number() }),
  canGenerate: z.boolean(),
});
export type AiStatus = z.infer<typeof aiStatusSchema>;

export const evidenceLinkSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('seo_page'), key: z.string().regex(/^[0-9a-f]{64}$/) }),
  z.object({ kind: z.literal('seo_query'), key: z.string().regex(/^[0-9a-f]{64}$/) }),
  z.object({ kind: z.literal('seo_rec'), id: z.string().uuid() }),
  z.object({ kind: z.literal('audit_finding'), runId: z.string().uuid(), id: z.string().uuid() }),
  z.object({ kind: z.literal('audit'), runId: z.string().uuid() }),
  z.object({ kind: z.literal('seo_performance') }),
  z.object({ kind: z.literal('seo_event'), id: z.string().uuid() }),
  z.object({ kind: z.literal('seo_update'), id: z.string().uuid() }),
  z.object({ kind: z.literal('competitors'), view: z.enum(['comparison', 'opportunities', 'changes']) }),
  z.object({ kind: z.literal('business_context') }),
  z.object({ kind: z.literal('none') }),
]).catch({ kind: 'none' });
export type EvidenceLink = z.infer<typeof evidenceLinkSchema>;

export const aiSourceSchema = z.object({ ref: z.string().max(40), type: z.string(), label: z.string().max(400), asOf: z.string().nullable(),
  link: evidenceLinkSchema });
export type AiSource = z.infer<typeof aiSourceSchema>;

export const BASIS = ['measured', 'observed', 'inferred'] as const;
export type Basis = (typeof BASIS)[number];
const priority = z.enum(['high', 'medium', 'low']);

const recommendationShape = {
  title: text, problem: text, why_it_matters: text, improvement: text, affected: text.catch(''), evidence: refs,
  how_to_implement: text, how_to_verify: text, basis: z.enum(BASIS).catch('inferred'),
};
export const aiRecommendationSchema = z.object({ ...recommendationShape, priority: priority.catch('medium') });
export type AiRecommendation = z.infer<typeof aiRecommendationSchema>;

const validationSchema = z.object({ rejected: z.number(), removedSentences: z.number(), relabelled: z.number() })
  .catch({ rejected: 0, removedSentences: 0, relabelled: 0 });
const common = { validation: validationSchema, limitations: z.array(z.string()).catch([]) };

export const summaryOutputSchema = z.object({
  headline: text, overview: text.catch(''), overview_refs: refs,
  visibility: z.object({ statement: text, evidence: refs }),
  strengths: list(z.object({ text, evidence: refs })),
  priorities: list(aiRecommendationSchema),
  missing_data: z.array(z.string()).catch([]),
  ...common,
});

export const copilotOutputSchema = z.object({
  answer: text, points: list(z.object({ text, evidence: refs })), next_steps: list(aiRecommendationSchema),
  unavailable: z.array(z.string()).catch([]), ...common,
});

export const SUGGESTION_KINDS = ['seo_title', 'meta_description', 'h1', 'heading_outline', 'content_improvement', 'faq', 'internal_link', 'cta'] as const;
export const aiSuggestionSchema = z.object({
  kind: z.enum(SUGGESTION_KINDS), proposed: text, alternatives: z.array(text).catch([]), assumptions: z.array(text).catch([]),
  current: z.string().nullable().catch(null), page_url: z.string().catch(''), ...recommendationShape,
});
export type AiSuggestion = z.infer<typeof aiSuggestionSchema>;
export const optimizeOutputSchema = z.object({ page_intent: text.catch(''), suggestions: list(aiSuggestionSchema), ...common });

export const INTENTS = ['informational', 'commercial', 'transactional', 'navigational', 'local'] as const;
export const aiKeywordSchema = z.object({ phrase: text, source: z.enum(['measured', 'ai_suggested']), intent: z.enum(INTENTS).catch('informational'),
  service: text.catch(''), target_page: text.catch(''), rationale: text, evidence: refs });
export const aiBriefSchema = z.object({ title: text, target_keyword: text, intent: z.enum(INTENTS).catch('informational'), audience: text.catch(''),
  why_it_matters: text, outline: z.array(text).catch([]), questions: z.array(text).catch([]), internal_links: z.array(text).catch([]),
  cta: text.catch(''), how_to_verify: text, evidence: refs });
export type AiBrief = z.infer<typeof aiBriefSchema>;
export const strategyOutputSchema = z.object({
  keywords: list(aiKeywordSchema),
  clusters: list(z.object({ name: text, keywords: z.array(text).catch([]), target_page: text.catch(''), rationale: text, evidence: refs })),
  briefs: list(aiBriefSchema), ...common,
});

export const aiPlanTaskSchema = z.object({ ...recommendationShape, horizon: z.enum(['now', 'week', 'month']), priority: priority.catch('medium'),
  effort: z.enum(['low', 'medium', 'high']).catch('medium'), expected_outcome: text.catch(''), dependencies: z.array(text).catch([]) });
export type AiPlanTask = z.infer<typeof aiPlanTaskSchema>;
export const planOutputSchema = z.object({ tasks: list(aiPlanTaskSchema), ...common });

/** Explanation of one performance event (M7): facts and hypotheses are separate; causes are never stated as fact. */
export const eventOutputSchema = z.object({
  what_happened: text, what_happened_refs: refs, timing: text.catch(''),
  affected: list(z.object({ text, evidence: refs })),
  evidence_points: list(z.object({ text, evidence: refs })),
  possible_explanations: list(z.object({ explanation: text, how_to_check: text, evidence: refs })),
  next_steps: list(aiRecommendationSchema),
  unknowns: z.array(z.string()).catch([]),
  ...common,
});

/** Recovery advice for one assessed update (M8): facts, hypotheses and actions are separate; causes are never stated as fact. */
export const recoveryOutputSchema = z.object({
  summary: text, summary_refs: refs,
  facts: list(z.object({ text, evidence: refs })),
  hypotheses: list(z.object({ hypothesis: text, how_to_check: text, evidence: refs })),
  actions: list(z.object({ title: text, action: text, why: text, verification: text, priority: priority.catch('medium'), evidence: refs })),
  cannot_tell: z.array(z.string()).catch([]),
  ...common,
});

/** Competitive strategy (M9): what the compared pages say, and advice for the own website. improvements is also the plan. */
export const competitiveImprovementSchema = z.object({ ...recommendationShape, priority: priority.catch('medium'), horizon: z.enum(['now', 'week', 'month']).catch('week') });
export type CompetitiveImprovement = z.infer<typeof competitiveImprovementSchema>;
export const competitiveOutputSchema = z.object({
  summary: text, summary_refs: refs,
  positioning: list(z.object({ text, evidence: refs })),
  differentiation: list(z.object({ idea: text, why: text, evidence: refs })),
  improvements: list(competitiveImprovementSchema),
  briefs: list(aiBriefSchema),
  cannot_tell: z.array(z.string()).catch([]),
  ...common,
});

export const OUTPUT_SCHEMAS = { summary: summaryOutputSchema, copilot: copilotOutputSchema, optimize: optimizeOutputSchema,
  strategy: strategyOutputSchema, plan: planOutputSchema, event: eventOutputSchema, recovery: recoveryOutputSchema,
  competitive: competitiveOutputSchema };
export type AiKind = keyof typeof OUTPUT_SCHEMAS;
export type AiOutput<K extends AiKind> = z.infer<(typeof OUTPUT_SCHEMAS)[K]>;

export const generationSchema = z.object({
  id: z.string().uuid(), kind: z.enum(['summary', 'copilot', 'optimize', 'strategy', 'plan', 'event', 'recovery', 'competitive']), output: z.record(z.string(), z.unknown()),
  sources: list(aiSourceSchema), provider: z.string(), model: z.string(), promptVersion: z.string(), evidenceAsOf: z.string().nullable(),
  createdAt: z.string(), finishedAt: z.string().nullable(), rejectedItems: z.number(), stale: z.boolean().nullable(),
});
export type AiGeneration<K extends AiKind = AiKind> = Omit<z.infer<typeof generationSchema>, 'output'> & { output: AiOutput<K> };

export const conversationSchema = z.object({ id: z.string().uuid(), title: z.string(), updatedAt: z.string() });
export const messageSchema = z.object({ id: z.number(), role: z.enum(['user', 'assistant']), content: z.string(),
  payload: z.record(z.string(), z.unknown()).nullable(), generationId: z.string().nullable(), createdAt: z.string() });
export type AiMessage = z.infer<typeof messageSchema>;

export const savedSuggestionSchema = z.object({
  id: z.string().uuid(), kind: z.string(), action_type: z.string().nullable(), page_key_hex: z.string().nullable(), page_display: z.string().nullable(),
  current_value: z.string().nullable(), proposed_value: z.string(), details: z.record(z.string(), z.unknown()), status: z.string(), edited: z.boolean(),
  created_at: z.string(), updated_at: z.string(), generation_id: z.string().nullable(),
});
export type SavedSuggestion = z.infer<typeof savedSuggestionSchema>;

export const TASK_STATUSES = ['suggested', 'awaiting_approval', 'approved', 'in_progress', 'applied', 'verified', 'failed', 'rejected', 'rolled_back'] as const;

// M6 (docs/architecture/m6-wordpress-action-engine.md §11.2). An executable task has an action_type and an execution
// computed on the server; execution.state is the only value the UI uses to label it. Both are absent on servers from
// before M6, so they default to null (a manual task, unchanged behaviour).
export const ACTION_TYPES = ['set_seo_title', 'set_meta_description'] as const;
export type ActionType = (typeof ACTION_TYPES)[number];
export const EXECUTION_STATES = ['needs_value', 'awaiting_approval', 'approved', 'applying', 'rolling_back', 'uncertain', 'applied_not_verified',
  'verified', 'conflict', 'failed', 'rolled_back', 'rejected'] as const;
export type ExecutionState = (typeof EXECUTION_STATES)[number];
const orNull = <T extends z.ZodTypeAny>(schema: T) => schema.nullable().default(null);
export const taskWarningSchema = z.object({ code: z.string().max(80), message: z.string().max(1000) });
export type TaskWarning = z.infer<typeof taskWarningSchema>;
export const wpObjectSchema = z.object({ type: z.enum(['post', 'page']), id: z.number().int().positive() });
export const executionSchema = z.object({
  state: z.enum(EXECUTION_STATES),
  revision: z.number().int().min(0),
  field: z.enum(['title', 'description']),
  wp_object: orNull(wpObjectSchema),
  before_value: orNull(text),
  proposed_value: orNull(text),
  approved_revision: orNull(z.number().int().min(0)),
  approved_by: orNull(z.string().max(200)),
  approved_at: orNull(z.string()),
  applied_at: orNull(z.string()),
  verified_at: orNull(z.string()),
  last_check_at: orNull(z.string()),
  next_check_at: orNull(z.string()),
  verify_attempts: z.number().int().min(0).default(0),
  last_observed_value: orNull(text),
  failure_code: orNull(z.string().max(80)),
  failure_message: orNull(z.string().max(1000)),
  warnings: z.array(taskWarningSchema).max(20).default([]),
  can_rollback: z.boolean().default(false),
});
export type TaskExecution = z.infer<typeof executionSchema>;

export const TASK_SOURCES = ['ai_plan', 'recommendation', 'suggestion', 'manual', 'audit_finding', 'performance_event', 'algorithm_update',
  'competitor'] as const;
export const taskSchema = z.object({
  id: z.string().uuid(), source: z.enum(TASK_SOURCES), source_ref: z.string().nullable(), title: z.string(),
  action: z.string(), rationale: z.string().nullable(), evidence: z.array(z.unknown()).catch([]), page_display: z.string().nullable(),
  page_key_hex: z.string().nullable(), priority: priority, effort: z.enum(['low', 'medium', 'high']).nullable(), horizon: z.enum(['now', 'week', 'month']),
  dependencies: z.array(z.string()).catch([]), expected_outcome: z.string().nullable(), verification_method: z.string().nullable(),
  notes: z.string().nullable(), status: z.enum(TASK_STATUSES), completion_source: z.enum(['manual', 'integration']).nullable(),
  created_at: z.string(), updated_at: z.string(), status_changed_at: z.string(),
  action_type: orNull(z.enum(ACTION_TYPES)),
  execution: orNull(executionSchema),
});
export type SeoTask = z.infer<typeof taskSchema>;
/** details: masked by the server (hashes, HTTP status, codes, observed values; never credentials). */
export const taskEventSchema = z.object({ id: z.number(), event: z.string(), from_status: z.string().nullable(), to_status: z.string().nullable(),
  completion_source: z.string().nullable(), actor: z.string(), created_at: z.string(),
  details: z.record(z.string(), z.unknown()).nullable().catch(null) });
export type TaskEvent = z.infer<typeof taskEventSchema>;
