// Builds Action Plan tasks from their sources. Every task is created from data the server loads itself (a stored plan,
// an open recommendation, a saved suggestion), never from task text sent by the browser, except manual tasks.
import type { ProjectContext } from './generate.ts';
import type { Result } from './types.ts';

export type TaskSource =
  | { type: 'plan'; generationId: string; index: number }
  | { type: 'recommendation'; id: string }
  | { type: 'suggestion'; id: string }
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

async function fromRecommendation(context: ProjectContext, id: string): Promise<Result<Task | null>> {
  const rec = await context.deps.store.recommendation(context.project.id, id);
  if (!rec.ok || !rec.value) return rec.ok ? { ok: true, value: null } : rec;
  const value = rec.value;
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

export function taskFrom(context: ProjectContext, source: TaskSource): Promise<Result<Task | null>> {
  switch (source.type) {
    case 'plan': return fromPlan(context, source);
    case 'recommendation': return fromRecommendation(context, source.id);
    case 'suggestion': return fromSuggestion(context, source.id);
    case 'manual': return Promise.resolve({ ok: true, value: { source: 'manual', source_ref: null, title: source.title, action: source.action,
      priority: source.priority, horizon: source.horizon } });
  }
}
