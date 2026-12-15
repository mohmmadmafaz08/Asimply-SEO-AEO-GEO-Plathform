// Structured output contracts for every AI capability. The model receives the JSON Schema generated from these zod
// schemas and the server parses every answer with them; references and claims are checked afterwards (validate.ts).
import { z } from 'zod';
import { cleanOutput } from './sanitize.ts';

// Length and count bounds are applied when parsing (truncation), not in the provider schema: Gemini refuses schemas
// whose nested bounds produce too many decoding states. Empty required text is rejected later by validate.ts.
const text = (max: number) => z.string().transform((value) => cleanOutput(value, max));
const optionalText = text;
const refs = z.array(z.string()).transform((values) => values.map((value) => value.slice(0, 40)).slice(0, 8))
  .describe('Up to 8 evidence references (the "ref" values of the evidence items) that support this item.');
const list = <T extends z.ZodTypeAny>(item: T, max: number) => z.array(item).transform((values) => values.slice(0, max))
  .describe(`At most ${max} items.`);

export const PRIORITY = ['high', 'medium', 'low'] as const;
export const EFFORT = ['low', 'medium', 'high'] as const;
export const BASIS = ['measured', 'observed', 'inferred'] as const;

/** The seven parts every recommendation must explain. */
const recommendationFields = {
  title: text(160).describe('Short, specific action title.'),
  problem: text(600).describe('The problem or opportunity, stated from the evidence.'),
  why_it_matters: text(600).describe('Why it matters to this specific business, its services and audience.'),
  improvement: text(1200).describe('The specific improvement, with ready-to-use wording where relevant.'),
  affected: text(300).describe('The affected page (its evidence ref or URL) or service.'),
  evidence: refs,
  how_to_implement: text(1200).describe('Concrete implementation steps.'),
  how_to_verify: text(600).describe('How to confirm the change worked, using data Asimply can check.'),
  basis: z.enum(BASIS).describe('measured: Search Console data; observed: Website Audit data; inferred: your judgement.'),
};
export const recommendationSchema = z.object({ ...recommendationFields, priority: z.enum(PRIORITY) });
export type Recommendation = z.output<typeof recommendationSchema>;

export const summarySchema = z.object({
  headline: text(220).describe('One sentence on the most important conclusion.'),
  overview: text(1200).describe('What the business offers, who it serves and how its website currently supports that.'),
  overview_refs: refs,
  visibility: z.object({ statement: text(700).describe('Search visibility, only from measured Search Console data, or say it is not measured.'),
    evidence: refs }),
  strengths: list(z.object({ text: text(400), evidence: refs }), 4),
  priorities: list(recommendationSchema, 5),
  missing_data: list(text(300), 5).describe('Up to 5 items: data that would change these conclusions and is not available.'),
});

export const copilotSchema = z.object({
  answer: text(2500).describe('Direct answer to the question, grounded in the evidence.'),
  points: list(z.object({ text: text(500), evidence: refs }), 8),
  next_steps: list(recommendationSchema, 3),
  unavailable: list(text(300), 5).describe('Up to 5 parts of the question the available data cannot answer.'),
});

export const SUGGESTION_KINDS = ['seo_title', 'meta_description', 'h1', 'heading_outline', 'content_improvement', 'faq', 'internal_link',
  'cta'] as const;
export const optimizeSchema = z.object({
  page_intent: text(400).describe('The search intent this page should serve, inferred from its content and the business.'),
  suggestions: list(z.object({
    kind: z.enum(SUGGESTION_KINDS),
    proposed: text(2000).describe('Ready-to-use text. heading_outline: one heading per line as "H2: ...". faq: "Q: ..." and "A: ..." lines.'),
    alternatives: list(text(400), 2).describe('Up to two alternative versions (titles, descriptions and H1 only).'),
    ...recommendationFields,
    assumptions: list(text(300), 3),
  }), 8),
});

export const INTENTS = ['informational', 'commercial', 'transactional', 'navigational', 'local'] as const;
const briefSchema = z.object({
  title: text(160), target_keyword: text(120), intent: z.enum(INTENTS), audience: text(300),
  why_it_matters: text(600), outline: list(text(200), 10).describe('Up to 10 headings as "H2: ..." and "H3: ...".'),
  questions: list(text(200), 6), internal_links: list(text(300), 5).describe('Up to 5 existing pages (refs or URLs) to link from or to.'),
  cta: text(200), how_to_verify: text(500), evidence: refs,
});
export const strategySchema = z.object({
  keywords: list(z.object({
    phrase: text(120),
    source: z.enum(['measured', 'ai_suggested']).describe('measured only when the phrase is a Search Console query in the evidence.'),
    intent: z.enum(INTENTS),
    service: text(160).describe('The product or service this keyword supports.'),
    target_page: optionalText(300).describe('Evidence ref or URL of the best existing page, or "new page".'),
    rationale: text(500),
    evidence: refs,
  }), 15),
  clusters: list(z.object({ name: text(120), keywords: list(text(120), 8), target_page: optionalText(300), rationale: text(500), evidence: refs }), 6),
  briefs: list(briefSchema, 3),
});

export const planSchema = z.object({
  tasks: list(z.object({
    ...recommendationFields,
    horizon: z.enum(['now', 'week', 'month']).describe('now: do today; week: within 7 days; month: within 30 days.'),
    priority: z.enum(PRIORITY),
    effort: z.enum(EFFORT),
    expected_outcome: text(500).describe('What should change, without promising rankings or traffic.'),
    dependencies: list(text(160), 3).describe('Up to 3 titles of other tasks in this plan that must come first.'),
  }), 12),
});

/** Explanation of one performance event (M7). Facts and hypotheses are separate fields; causes are never stated as fact. */
export const eventSchema = z.object({
  what_happened: text(800).describe('What changed, for which page, query or the whole site, quoting the figures of E1.'),
  what_happened_refs: refs,
  timing: text(400).describe('When: the compared periods and when the change was detected.'),
  affected: list(z.object({ text: text(400), evidence: refs }), 6).describe('Up to 6 pages, queries, devices or countries most affected.'),
  evidence_points: list(z.object({ text: text(500), evidence: refs }), 8).describe('Up to 8 observations from the evidence, facts only.'),
  possible_explanations: list(z.object({
    explanation: text(500).describe('A hypothesis worded with "may" or "could", never as a fact.'),
    how_to_check: text(500).describe('How a person can confirm or rule it out.'),
    evidence: refs,
  }), 5),
  next_steps: list(recommendationSchema, 3),
  unknowns: list(text(300), 5).describe('Up to 5 things the available data cannot tell.'),
});

/** Recovery advice for one official update (M8). Facts, hypotheses and actions are separate; the assessment (A1) is the
 * source of truth and is never restated as a cause. */
export const recoverySchema = z.object({
  summary: text(800).describe('What Asimply measured around this update for this site, quoting the figures of A1. No causes.'),
  summary_refs: refs,
  facts: list(z.object({ text: text(500), evidence: refs }), 8).describe('Up to 8 observations from the evidence, facts only.'),
  hypotheses: list(z.object({
    hypothesis: text(500).describe('A possible explanation worded with "may" or "could", never as a fact.'),
    how_to_check: text(500).describe('How a person can confirm or rule it out with data Asimply or Search Console shows.'),
    evidence: refs,
  }), 5),
  actions: list(z.object({
    title: text(160), action: text(800).describe('A concrete step a person can carry out.'),
    why: text(500).describe('Why this step, from the evidence.'), verification: text(400).describe('How to confirm the step was done.'),
    priority: z.enum(PRIORITY), evidence: refs,
  }), 5),
  cannot_tell: list(text(300), 5).describe('Up to 5 things the available data cannot tell.'),
});

/** Competitive strategy (M9). Observations about competitors are separate from advice for the own website. */
export const competitiveSchema = z.object({
  summary: text(1000).describe('How the business is positioned next to the compared websites and what to do first. Only what the pages say.'),
  summary_refs: refs,
  positioning: list(z.object({ text: text(400), evidence: refs }), 6).describe('Up to 6 observations on how the websites present themselves, facts only.'),
  differentiation: list(z.object({ idea: text(400).describe('A way to stand apart that the business can back up with facts it already states.'),
    why: text(400), evidence: refs }), 4),
  improvements: list(z.object({ ...recommendationFields, priority: z.enum(PRIORITY), horizon: z.enum(['now', 'week', 'month']) }), 6)
    .describe('Up to 6 changes to the own website, ordered as a plan. Original wording only.'),
  briefs: list(briefSchema, 3).describe('Up to 3 briefs for service pages or articles, in original wording.'),
  cannot_tell: list(text(300), 5).describe('Up to 5 things a comparison of public pages cannot tell.'),
});

export const OUTPUT_SCHEMAS = { summary: summarySchema, copilot: copilotSchema, optimize: optimizeSchema, strategy: strategySchema,
  plan: planSchema, event: eventSchema, recovery: recoverySchema, competitive: competitiveSchema } as const;
export type AiKind = keyof typeof OUTPUT_SCHEMAS;
export type AiOutput<K extends AiKind> = z.output<(typeof OUTPUT_SCHEMAS)[K]>;

/** JSON Schema for the provider (input side, so the string transforms are omitted). */
export function jsonSchemaFor(kind: AiKind): Record<string, unknown> {
  const schema = z.toJSONSchema(OUTPUT_SCHEMAS[kind], { io: 'input' }) as Record<string, unknown>;
  delete schema.$schema;
  return schema;
}
