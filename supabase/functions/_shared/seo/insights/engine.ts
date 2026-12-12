// One deterministic insight generation: the same inputs always give the same payload. The payload is what
// public.seo_store_insights stores atomically.
import { ACTION_PLAN, consolidate, linkSamePage } from './action-plan.ts';
import { type Candidate, EXTRACTOR_VERSION, extractCandidates } from './candidates.ts';
import { buildContext } from './context.ts';
import type { EngineInputs } from './inputs.ts';
import { CLASSIFIER_VERSION, classifyIntent, type IntentSignal } from './intent.ts';
import { type Draft, ENGINE_VERSION, finalize, type Recommendation } from './recommendation.ts';
import { IDEAS_VERSION, type KeywordIdea, keywordIdeas } from './keyword-ideas.ts';
import { changeRules } from './rules-changes.ts';
import { contentGapRules } from './rules-content.ts';
import { indexingRules } from './rules-indexing.ts';
import { internalLinkRules } from './rules-links.ts';
import { pageRules } from './rules-pages.ts';
import { queryRules } from './rules-queries.ts';
import type { Thresholds } from './thresholds.ts';

export const MAX_PER_TYPE = 50;
export const MAX_RECOMMENDATIONS = 500;
const MAX_INTENTS = 5000;

export type InsightPayload = {
  engine_version: string;
  classifier_version: string;
  extractor_version: string;
  audit_run_id: string | null;
  search_console_included: boolean;
  period: { start: string; end: string; compare_start: string; compare_end: string } | null;
  thresholds: Thresholds;
  candidates: Candidate[];
  /** Phrases built from the business context (ideas-v1), never observed searches. */
  keyword_ideas: KeywordIdea[];
  ideas_version: string;
  intents: { keyword: string; intent: string; signals: IntentSignal[] }[];
  recommendations: Recommendation[];
};

const PRIORITY_RANK = { high: 0, medium: 1, low: 2 } as const;

function demandOf(draft: Draft): number {
  const value = draft.evidence.impressions ?? draft.evidence.query_impressions;
  return typeof value === 'number' ? value : 0;
}

function select(drafts: Draft[]): Draft[] {
  const ordered = [...drafts].sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || demandOf(b) - demandOf(a)
    || a.type.localeCompare(b.type) || a.subjectKey.localeCompare(b.subjectKey));
  const perType = new Map<string, number>();
  const seen = new Set<string>();
  const chosen: Draft[] = [];
  for (const draft of ordered) {
    const identity = `${draft.type}|${draft.subjectKey}`;
    const count = perType.get(draft.type) ?? 0;
    if (seen.has(identity) || count >= MAX_PER_TYPE) continue;
    seen.add(identity);
    perType.set(draft.type, count + 1);
    chosen.push(draft);
    if (chosen.length >= MAX_RECOMMENDATIONS) break;
  }
  return chosen;
}

export async function generateInsights(inputs: EngineInputs): Promise<InsightPayload> {
  const searchIncluded = Boolean(inputs.search && inputs.period && (inputs.search.current.days_fetched ?? 0) > 0);
  // Without usable Search Console data the search-based rules see no search inputs at all.
  const context = buildContext(searchIncluded ? inputs : { ...inputs, search: null });
  const drafts = consolidate([
    ...queryRules(context), ...changeRules(context), ...contentGapRules(context), ...internalLinkRules(context),
    ...pageRules(context), ...indexingRules(context),
  ]);
  const chosen = select(drafts);
  linkSamePage(chosen);
  const candidates = extractCandidates(inputs.audit.pages, inputs.business, context.intentContext.brandTerms);
  const ideas = keywordIdeas(context);
  const intents = new Map(context.intents);
  for (const { phrase } of [...ideas, ...candidates]) if (!intents.has(phrase)) intents.set(phrase, classifyIntent(phrase, context.intentContext));
  const recommendations = await Promise.all(chosen.map((draft) => finalize(draft, searchIncluded ? inputs.period : null, ACTION_PLAN[draft.type])));
  return {
    engine_version: ENGINE_VERSION,
    classifier_version: CLASSIFIER_VERSION,
    extractor_version: EXTRACTOR_VERSION,
    audit_run_id: inputs.audit.run?.id ?? null,
    search_console_included: searchIncluded,
    period: searchIncluded && inputs.period ? { start: inputs.period.start, end: inputs.period.end,
      compare_start: inputs.period.compareStart, compare_end: inputs.period.compareEnd } : null,
    thresholds: context.thresholds,
    candidates,
    keyword_ideas: ideas,
    ideas_version: IDEAS_VERSION,
    intents: [...intents].filter(([keyword]) => keyword.length <= 500).slice(0, MAX_INTENTS).map(([keyword, result]) => ({ keyword, intent: result.intent, signals: result.signals })),
    recommendations,
  };
}
