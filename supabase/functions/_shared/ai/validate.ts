// Server-side checks on a parsed model answer. References must name evidence items; items without valid evidence are
// rejected; unsupported sentences are removed (claims.ts); measured labels must match measured data; current page values
// always come from the evidence, never from the model. The result records what was rejected or changed.
import { claimProblem, scrubSentences, type ClaimProblem } from './claims.ts';
import { hasMarkup } from './sanitize.ts';
import type { Evidence, EvidenceItem, EvidenceType, PageFacts } from './evidence.ts';
import type { AiKind, AiOutput, Recommendation } from './schemas.ts';

/** Why an item was withheld: a claim problem in proposed copy, no valid evidence, or a required part emptied by the checks. */
export type Withheld = { item: string; reason: string };
export type Validation = { rejected: number; removedSentences: number; relabelled: number;
  problems: Partial<Record<ClaimProblem, number>>; withheld: Withheld[] };
export type Validated<K extends AiKind> = { output: AiOutput<K> & { validation: Validation }; sources: EvidenceItem[] };

const MEASURED: EvidenceType[] = ['search_totals', 'query', 'search_page', 'inspection', 'performance_event', 'event_contributor', 'update_impact',
  'update_contributor'];
const OBSERVED: EvidenceType[] = ['audit', 'page', 'finding', 'recommendation', 'candidate', 'site', 'business', 'website_change', 'search_update',
  'investigation', 'recovery_item', 'competitor_comparison', 'competitor_site', 'competitor_topic', 'competitor_opportunity', 'competitor_change'];
export const NOT_MEASURED = 'Search visibility is not measured: no Google Search Console data is available for this period.';

export class Checker {
  readonly used = new Map<string, EvidenceItem>();
  readonly stats: Validation = { rejected: 0, removedSentences: 0, relabelled: 0, problems: {}, withheld: [] };
  /** An additional sentence check applied to all explanatory text (event explanations: cause attribution). */
  constructor(readonly evidence: Evidence, readonly extraCheck?: (sentence: string) => ClaimProblem | null) {}

  note(problem: ClaimProblem) {
    this.stats.problems[problem] = (this.stats.problems[problem] ?? 0) + 1;
  }

  reject(item: string, reason: string): null {
    this.stats.rejected += 1;
    this.stats.withheld.push({ item: item.slice(0, 120), reason });
    return null;
  }

  /** Known references only (unknown ones are dropped). */
  valid(values: string[]): string[] {
    return [...new Set(values.map((value) => value.trim()))].filter((ref) => this.evidence.byRef.has(ref));
  }

  /** Records references of an accepted item as sources of the answer. */
  refs(values: string[]): string[] {
    const valid = this.valid(values);
    for (const ref of valid) this.used.set(ref, this.evidence.byRef.get(ref)!);
    return valid;
  }

  /** Explanatory text: unsupported sentences removed. */
  prose(text: string, extra?: (sentence: string) => ClaimProblem | null): string {
    const result = scrubSentences(text, this.evidence.numbers, extra ?? this.extraCheck);
    this.stats.removedSentences += result.problems.length;
    result.problems.forEach((problem) => this.note(problem));
    return result.text;
  }

  /** The problem that rules out website copy offered for use (HTML tags or any claim problem), or null. */
  copyProblem(text: string): ClaimProblem | null {
    const problem = hasMarkup(text) ? 'markup' : claimProblem(text, this.evidence.numbers);
    if (problem) this.note(problem);
    return problem;
  }

  copyOk(text: string): boolean {
    return this.copyProblem(text) === null;
  }

  basis(requested: Recommendation['basis'], refs: string[]): Recommendation['basis'] {
    const types = refs.map((ref) => this.evidence.byRef.get(ref)!.type);
    const actual = types.some((type) => MEASURED.includes(type)) ? 'measured'
      : types.some((type) => OBSERVED.includes(type)) ? 'observed' : 'inferred';
    const rank = { inferred: 0, observed: 1, measured: 2 } as const;
    if (rank[requested] <= rank[actual]) return requested;
    this.stats.relabelled += 1;
    return actual;
  }

  /** A recommendation-shaped item, or null when it has no valid evidence or loses a required part. */
  recommendation<T extends Omit<Recommendation, 'priority'>>(item: T): T | null {
    const evidence = this.valid(item.evidence);
    const fields = { problem: this.prose(item.problem), why_it_matters: this.prose(item.why_it_matters),
      improvement: this.prose(item.improvement), how_to_implement: this.prose(item.how_to_implement),
      how_to_verify: this.prose(item.how_to_verify), title: this.prose(item.title) };
    if (evidence.length === 0) return this.reject(item.title, 'no valid evidence reference');
    const emptied = Object.entries(fields).find(([, value]) => value.length === 0);
    if (emptied) return this.reject(item.title, `${emptied[0]} removed by the claim checks`);
    this.refs(evidence);
    // A valid page reference in "affected" is kept as a source so the item links to its page.
    const affected = this.refs([item.affected]).length > 0 ? item.affected.trim() : this.prose(item.affected);
    return { ...item, ...fields, affected, evidence, basis: this.basis(item.basis, evidence) };
  }

  list<T>(items: T[], check: (item: T) => T | null): T[] {
    return items.flatMap((item) => {
      const result = check(item);
      return result ? [result] : [];
    });
  }

  pointed<T extends { text: string; evidence: string[] }>(item: T): T | null {
    const evidence = this.valid(item.evidence);
    const text = this.prose(item.text);
    if (evidence.length === 0) return this.reject(item.text, 'no valid evidence reference');
    if (!text) return this.reject(item.text, 'text removed by the claim checks');
    return { ...item, text, evidence: this.refs(evidence) };
  }

  result<K extends AiKind>(output: AiOutput<K>): Validated<K> {
    return { output: { ...output, validation: this.stats }, sources: [...this.used.values()] };
  }
}

export function validateSummary(raw: AiOutput<'summary'>, evidence: Evidence): Validated<'summary'> {
  const check = new Checker(evidence);
  const visibility = evidence.hasSearchData
    ? { statement: check.prose(raw.visibility.statement) || NOT_MEASURED, evidence: check.refs(raw.visibility.evidence) }
    : { statement: NOT_MEASURED, evidence: [] };
  return check.result<'summary'>({
    headline: check.prose(raw.headline) || 'Summary of the available evidence',
    overview: check.prose(raw.overview),
    overview_refs: check.refs(raw.overview_refs),
    visibility,
    strengths: check.list(raw.strengths, (item) => check.pointed(item)),
    priorities: check.list(raw.priorities, (item) => check.recommendation(item)),
    missing_data: raw.missing_data.map((item) => check.prose(item)).filter(Boolean),
  });
}

export function validateCopilot(raw: AiOutput<'copilot'>, evidence: Evidence): Validated<'copilot'> {
  const check = new Checker(evidence);
  return check.result<'copilot'>({
    answer: check.prose(raw.answer) || 'The available evidence does not support an answer to this question.',
    points: check.list(raw.points, (item) => check.pointed(item)),
    next_steps: check.list(raw.next_steps, (item) => check.recommendation(item)),
    unavailable: raw.unavailable.map((item) => check.prose(item)).filter(Boolean),
  });
}

type PageSubject = PageFacts;
type Suggestion = AiOutput<'optimize'>['suggestions'][number];
export type CheckedSuggestion = Suggestion & { current: string | null; page_ref: string; page_url: string };

function currentValue(kind: Suggestion['kind'], page: PageSubject): string | null {
  if (kind === 'seo_title') return page.title;
  if (kind === 'meta_description') return page.description;
  if (kind === 'h1') return page.h1;
  return null;
}

export function validateOptimize(raw: AiOutput<'optimize'>, evidence: Evidence, page: PageSubject):
  Validated<'optimize'> & { suggestions: CheckedSuggestion[] } {
  const check = new Checker(evidence);
  check.refs([page.ref]);
  const suggestions = raw.suggestions.flatMap((item): CheckedSuggestion[] => {
    const problem = check.copyProblem(item.proposed);
    if (problem) {
      check.reject(`${item.kind}: ${item.title}`, `proposed copy: ${problem}`);
      return [];
    }
    const base = check.recommendation({ ...item, evidence: [...item.evidence, page.ref] });
    if (!base) return [];
    return [{ ...base, affected: page.url, alternatives: item.alternatives.filter((value) => check.copyOk(value)),
      assumptions: item.assumptions.map((value) => check.prose(value)).filter(Boolean),
      current: currentValue(item.kind, page), page_ref: page.ref, page_url: page.url }];
  });
  const result = check.result<'optimize'>({ page_intent: check.prose(raw.page_intent), suggestions });
  return { ...result, suggestions };
}

export type Brief = AiOutput<'strategy'>['briefs'][number];

/** A content brief, or null when it has no valid evidence, loses its explanation or contains unusable copy. */
export function checkBrief(check: Checker, brief: Brief): Brief | null {
  const evidenceRefs = check.valid(brief.evidence);
  const why = check.prose(brief.why_it_matters);
  const verify = check.prose(brief.how_to_verify);
  if (evidenceRefs.length === 0) return check.reject(brief.title, 'no valid evidence reference');
  if (!why || !verify) return check.reject(brief.title, 'explanation removed by the claim checks');
  const problem = [brief.title, brief.cta, ...brief.outline, ...brief.questions].map((value) => check.copyProblem(value))
    .find((value) => value !== null);
  if (problem) return check.reject(brief.title, `brief copy: ${problem}`);
  return { ...brief, why_it_matters: why, how_to_verify: verify, evidence: check.refs(evidenceRefs) };
}

export function validateStrategy(raw: AiOutput<'strategy'>, evidence: Evidence): Validated<'strategy'> {
  const check = new Checker(evidence);
  const keywords = raw.keywords.flatMap((item) => {
    const problem = check.copyProblem(item.phrase);
    if (problem) {
      check.reject(item.phrase, `keyword: ${problem}`);
      return [];
    }
    const measured = evidence.observedQueries.has(item.phrase.toLowerCase());
    if (item.source === 'measured' && !measured) check.stats.relabelled += 1;
    const rationale = check.prose(item.rationale);
    if (!rationale) {
      check.reject(item.phrase, 'rationale removed by the claim checks');
      return [];
    }
    return [{ ...item, source: measured ? 'measured' as const : 'ai_suggested' as const, rationale, evidence: check.refs(item.evidence) }];
  });
  const clusters = raw.clusters.flatMap((item) => {
    const rationale = check.prose(item.rationale);
    return rationale ? [{ ...item, rationale, evidence: check.refs(item.evidence) }] : [];
  });
  const briefs = check.list(raw.briefs, (brief) => checkBrief(check, brief));
  return check.result<'strategy'>({ keywords, clusters, briefs });
}

export function validatePlan(raw: AiOutput<'plan'>, evidence: Evidence): Validated<'plan'> {
  const check = new Checker(evidence);
  const tasks = check.list(raw.tasks, (task) => {
    const base = check.recommendation(task);
    if (!base) return null;
    return { ...base, expected_outcome: check.prose(task.expected_outcome) || 'See the verification step.' };
  });
  const titles = new Set(tasks.map((task) => task.title));
  const linked = tasks.map((task) => ({ ...task, dependencies: task.dependencies.filter((title) => titles.has(title) && title !== task.title) }));
  return check.result<'plan'>({ tasks: linked });
}
