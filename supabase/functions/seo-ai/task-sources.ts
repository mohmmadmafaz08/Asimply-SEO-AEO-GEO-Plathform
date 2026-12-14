// Builds Action Plan tasks from their sources. Every task is created from data the server loads itself (a stored plan,
// an open recommendation, a saved suggestion, an audit finding, a performance event), never from task text sent by the browser, except manual
// tasks. Executable tasks (M6: set_seo_title, set_meta_description) also carry the page's original URL, read here on the
// server; creating one changes nothing on the website.
import type { ProjectContext } from './generate.ts';
import { fromEvent } from './task-event.ts';
import { fromRecovery } from './task-recovery.ts';
import type { Result } from './types.ts';

export type ActionType = 'set_seo_title' | 'set_meta_description';
/** Recommendation types that concern a page's SEO title or meta description (the user picks which field to change). */
export const EXECUTABLE_RECOMMENDATIONS = new Set(['weak_metadata', 'metadata_alignment', 'low_ctr']);
const FINDING_ACTIONS: [RegExp, ActionType][] = [[/^metadata\.title\./, 'set_seo_title'], [/^metadata\.description\./, 'set_meta_description']];
const FIELD_TEXT: Record<ActionType, string> = { set_seo_title: 'SEO title', set_meta_description: 'meta description' };
const HTTP_URL = /^https?:\/\//;

/** The fixed outcome and verification of an executable task: a change on the live page, never a ranking claim. */
function executable(actionType: ActionType, targetUrl: string): Task {
  const field = FIELD_TEXT[actionType];
  return { action_type: actionType, target_url: targetUrl.slice(0, 2048), effort: 'low',
    expected_outcome: `The page's ${field} in WordPress is the approved text, and the live page shows it.`,
    verification_method: `After applying, Asimply re-reads the public page and compares its ${field} with the approved text. This shows the change is live; it does not show rankings or clicks.` };
}

export type TaskSource =
  | { type: 'plan'; generationId: string; index: number }
  | { type: 'recommendation'; id: string; actionType?: ActionType }
  | { type: 'suggestion'; id: string }
  | { type: 'finding'; findingId: string }
  | { type: 'event'; eventId: string }
  | { type: 'recovery'; updateId: string; key: string; actionType?: ActionType }
  | { type: 'manual'; title: string; action: string; priority: 'high' | 'medium' | 'low'; horizon: 'now' | 'week' | 'month' };

type Task = Record<string, unknown>;
type Source = { ref?: string; type?: string; label?: string; link?: { kind?: string; key?: string } };

const KIND_LABEL: Record<string, string> = { seo_title: 'SEO title', meta_description: 'meta description', h1: 'main heading (H1)',
  heading_outline: 'heading structure', content_improvement: 'page content', faq: 'FAQ section', internal_link: 'internal links', cta: 'call to action',
  content_brief: 'new content' };

const str = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : null);
const join = (parts: (string | null)[], max: number) => parts.filter(Boolean).join('\n\n').slice(0, max);

async function fromPlan(context: ProjectContext, source: Extract<TaskSource, { type: 'plan' }>): Promise<Result<Task | null>> {
  const generation = await context.deps.store.generation(context.project.id, source.generationId);
  if (!generation.ok) return generation;
  if (!generation.value || generation.value.kind !== 'plan' || generation.value.status !== 'succeeded') return { ok: true, value: null };
  const tasks = (generation.value.output?.tasks ?? []) as Record<string, unknown>[];
  const item = tasks[source.index];
  if (!item) return { ok: true, value: null };
  const sources = (generation.value.sources ?? []) as Source[];
  const refs = Array.isArray(item.evidence) ? item.evidence as string[] : [];
  const evidence = sources.filter((entry) => entry.ref && refs.includes(entry.ref)).slice(0, 20);
  const isPage = (entry: Source) => entry.type === 'page' && entry.link?.kind === 'seo_page';
  const page = sources.find((entry) => entry.ref === item.affected && isPage(entry)) ?? evidence.find(isPage);
  return { ok: true, value: {
    source: 'ai_plan', source_ref: `${source.generationId}:${source.index}`, title: str(item.title, 200),
    action: join([str(item.improvement, 1000), str(item.how_to_implement, 990)], 2000),
    rationale: join([str(item.problem, 990), str(item.why_it_matters, 1000)], 2000), evidence,
    page_display: page?.label?.replace(/^Page /, '').slice(0, 2048) ?? str(item.affected, 300), page_key: page?.link?.key ?? null,
    priority: item.priority, effort: item.effort, horizon: item.horizon, dependencies: item.dependencies ?? [],
    expected_outcome: str(item.expected_outcome, 1000), verification_method: str(item.how_to_verify, 1000),
  } };
}

async function fromRecommendation(context: ProjectContext, id: string, actionType?: ActionType): Promise<Result<Task | null>> {
  const rec = await context.deps.store.recommendation(context.project.id, id);
  if (!rec.ok || !rec.value) return rec.ok ? { ok: true, value: null } : rec;
  const value = rec.value;
  if (actionType) {
    // Only page recommendations about titles or descriptions, with a known page, become WordPress changes.
    if (!EXECUTABLE_RECOMMENDATIONS.has(value.type) || !value.pageKey || !value.targetUrl || !HTTP_URL.test(value.targetUrl)) return { ok: true, value: null };
    return { ok: true, value: {
      source: 'recommendation', source_ref: `${value.id}:${actionType}`, title: `Set the ${FIELD_TEXT[actionType]}: ${value.title}`.slice(0, 200),
      action: `Write a new ${FIELD_TEXT[actionType]} for this page. ${value.nextAction ?? ''}`.trim().slice(0, 2000),
      rationale: value.explanation?.slice(0, 2000) ?? null, evidence: [{ type: 'recommendation', id: value.id, label: value.title.slice(0, 200) }],
      page_display: value.pageDisplay, page_key: value.pageKey, priority: value.priority,
      horizon: value.priority === 'high' ? 'now' : value.priority === 'medium' ? 'week' : 'month', ...executable(actionType, value.targetUrl),
    } };
  }
  return { ok: true, value: {
    source: 'recommendation', source_ref: value.id, title: value.title.slice(0, 200), action: (value.nextAction ?? value.title).slice(0, 2000),
    rationale: value.explanation?.slice(0, 2000) ?? null, evidence: [{ type: 'recommendation', id: value.id, label: value.title.slice(0, 200) }],
    page_display: value.pageDisplay, page_key: value.pageKey, priority: value.priority, effort: value.effort,
    horizon: value.priority === 'high' ? 'now' : value.priority === 'medium' ? 'week' : 'month',
    verification_method: 'Refresh SEO Intelligence after the next audit or Search Console sync and confirm this opportunity is no longer detected.',
  } };
}

async function fromSuggestion(context: ProjectContext, id: string): Promise<Result<Task | null>> {
  const suggestion = await context.deps.store.suggestion(context.project.id, id);
  if (!suggestion.ok || !suggestion.value || suggestion.value.status !== 'saved') return suggestion.ok ? { ok: true, value: null } : suggestion;
  const value = suggestion.value;
  const details = (value.details ?? {}) as Record<string, unknown>;
  const label = KIND_LABEL[String(value.kind)] ?? 'page';
  const page = str(value.page_display, 2048);
  const proposed = String(value.proposed_value);
  const actionType = value.action_type === 'set_seo_title' || value.action_type === 'set_meta_description' ? value.action_type as ActionType : null;
  const pageKey = typeof value.page_key_hex === 'string' ? value.page_key_hex : null;
  if (actionType && pageKey) {
    const url = await context.deps.store.pageUrl(context.project.id, pageKey);
    if (!url.ok) return url;
    if (url.value && HTTP_URL.test(url.value)) {
      // The saved suggestion's text is the first draft; an editor still proposes it against the live value.
      return { ok: true, value: {
        source: 'suggestion', source_ref: String(value.id), title: (str(details.title, 200) ?? `Set the ${FIELD_TEXT[actionType]}`).slice(0, 200),
        action: `Set the ${FIELD_TEXT[actionType]}${page ? ` of ${page}` : ''} to the reviewed text.`.slice(0, 2000),
        rationale: join([str(details.problem, 990), str(details.why_it_matters, 1000)], 2000) || null,
        evidence: Array.isArray(details.sources) ? details.sources.slice(0, 20) : [], page_display: page, page_key: pageKey,
        priority: details.priority ?? 'medium', horizon: 'week', draft_value: proposed.slice(0, 2000), ...executable(actionType, url.value),
      } };
    }
  }
  return { ok: true, value: {
    source: 'suggestion', source_ref: String(value.id), title: (str(details.title, 200) ?? `Update the ${label}`).slice(0, 200),
    action: (value.kind === 'content_brief' ? `Write and publish new content from this brief:\n\n${proposed}`
      : `Change the ${label}${page ? ` of ${page}` : ''} to:\n\n${proposed}`).slice(0, 2000),
    rationale: join([str(details.problem, 990), str(details.why_it_matters, 1000)], 2000) || null,
    evidence: Array.isArray(details.sources) ? details.sources.slice(0, 20) : [], page_display: page, page_key: value.page_key_hex ?? null,
    priority: details.priority ?? 'medium', effort: 'low', horizon: 'week',
    verification_method: str(details.how_to_verify, 1000) ?? `Re-run the Website Audit and confirm the page shows the new ${label}.`,
  } };
}

const SEVERITY_PRIORITY: Record<string, string> = { critical: 'high', high: 'high', medium: 'medium' };

/** A Website Audit finding about one page's title or meta description (M6). Site-wide findings have no page to change. */
async function fromFinding(context: ProjectContext, id: string): Promise<Result<Task | null>> {
  const found = await context.deps.store.finding(context.project.id, id);
  if (!found.ok || !found.value) return found.ok ? { ok: true, value: null } : found;
  const finding = found.value;
  const actionType = FINDING_ACTIONS.find(([rule]) => rule.test(finding.ruleId))?.[1];
  if (!actionType || !finding.pageUrl || !HTTP_URL.test(finding.pageUrl) || !finding.pageKey) return { ok: true, value: null };
  const priority = SEVERITY_PRIORITY[finding.severity] ?? 'low';
  return { ok: true, value: {
    source: 'audit_finding', source_ref: finding.id, title: `${finding.title}`.slice(0, 200),
    action: (finding.recommendation ?? `Write a new ${FIELD_TEXT[actionType]} for this page.`).slice(0, 2000),
    rationale: finding.description?.slice(0, 2000) ?? null, evidence: [{ kind: 'audit_finding', runId: finding.runId, id: finding.id }],
    page_display: finding.pageDisplay, page_key: finding.pageKey, priority, horizon: priority === 'high' ? 'now' : priority === 'medium' ? 'week' : 'month',
    ...executable(actionType, finding.pageUrl),
  } };
}

export function taskFrom(context: ProjectContext, source: TaskSource): Promise<Result<Task | null>> {
  switch (source.type) {
    case 'plan': return fromPlan(context, source);
    case 'recommendation': return fromRecommendation(context, source.id, source.actionType);
    case 'suggestion': return fromSuggestion(context, source.id);
    case 'finding': return fromFinding(context, source.findingId);
    case 'event': return fromEvent(context, source.eventId);
    case 'recovery': return fromRecovery(context, source);
    case 'manual': return Promise.resolve({ ok: true, value: { source: 'manual', source_ref: null, title: source.title, action: source.action,
      priority: source.priority, horizon: source.horizon } });
  }
}
