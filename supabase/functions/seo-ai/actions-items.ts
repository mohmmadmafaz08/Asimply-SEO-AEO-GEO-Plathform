// Saved suggestions and Action Plan tasks. Nothing here writes to a website: executable tasks are changed only through
// the wordpress function's approval flow and the worker.
import { cleanOutput } from '../_shared/ai/sanitize.ts';
import type { ProjectContext } from './generate.ts';
import type { SeoAiRequest } from './handler.ts';
import { failure, jsonResponse, unavailable } from './responses.ts';
import { taskFrom } from './task-sources.ts';
import type { GenerationKind } from './types.ts';
import { executionView } from '../_shared/wordpress/execution.ts';

type ItemRequest = Exclude<SeoAiRequest, { action: 'status' | 'latest' | 'generate' | 'ask' | 'conversations' | 'messages' }>;
type Item = Record<string, unknown>;

const ACTION_TYPES: Record<string, string> = { seo_title: 'set_seo_title', meta_description: 'set_meta_description' };
const notFound = (what: string) => failure(404, 'NOT_FOUND', `${what} not found.`);

/** Where the items people can save live in each stored answer. */
const SUGGESTION_LISTS: Partial<Record<GenerationKind, string>> = { optimize: 'suggestions', competitive: 'improvements' };
const BRIEF_LISTS: Partial<Record<GenerationKind, string>> = { strategy: 'briefs', competitive: 'briefs' };

async function storedItem(context: ProjectContext, generationId: string, lists: Partial<Record<GenerationKind, string>>, index: number) {
  const generation = await context.deps.store.generation(context.project.id, generationId);
  if (!generation.ok) return { ok: false as const, response: unavailable('load the AI result') };
  const list = generation.value ? lists[generation.value.kind] : undefined;
  if (!generation.value || !list || generation.value.status !== 'succeeded') {
    return { ok: false as const, response: notFound('AI result') };
  }
  const items = (generation.value.output?.[list] ?? []) as Item[];
  const item = items[index];
  if (!item) return { ok: false as const, response: notFound('Suggestion') };
  const refs = Array.isArray(item.evidence) ? item.evidence as string[] : [];
  const sources = (generation.value.sources as { ref?: string }[]).filter((entry) => entry.ref && refs.includes(entry.ref));
  return { ok: true as const, generation: generation.value, item, sources };
}

async function saveSuggestion(context: ProjectContext, body: Extract<ItemRequest, { action: 'suggestion_save' }>): Promise<Response> {
  const found = await storedItem(context, body.generationId, SUGGESTION_LISTS, body.index);
  if (!found.ok) return found.response;
  const { generation } = found;
  const competitive = generation.kind === 'competitive';
  // Strategy improvements have no target field: they are saved as content improvements for the team to carry out.
  const item: Item = competitive ? { ...found.item, kind: 'content_improvement', proposed: found.item.improvement, from: 'competitive' } : found.item;
  const original = String(item.proposed);
  const proposed = body.proposed ? cleanOutput(body.proposed, 2000) : original;
  const kind = String(item.kind);
  const saved = await context.deps.store.insertSuggestion({ projectId: context.project.id, organizationId: context.project.organizationId,
    generationId: generation.id, kind, actionType: ACTION_TYPES[kind] ?? null, pageKey: generation.subjectKey || null,
    pageDisplay: typeof item.page_url === 'string' ? item.page_url : null, currentValue: typeof item.current === 'string' ? item.current : null,
    proposedValue: proposed, details: { ...item, proposed: undefined, sources: found.sources, model: generation.model,
      generated_at: generation.createdAt }, edited: proposed !== original, actor: context.subject });
  return saved.ok ? jsonResponse({ success: true, id: saved.value }) : unavailable('save the suggestion');
}

function briefText(brief: Item): string {
  const lines = (key: string) => (Array.isArray(brief[key]) ? brief[key] as string[] : []);
  return [`Title: ${brief.title}`, `Target keyword: ${brief.target_keyword} (${brief.intent})`, `Audience: ${brief.audience}`,
    'Outline:', ...lines('outline'), 'Questions to answer:', ...lines('questions').map((q) => `- ${q}`),
    'Internal links:', ...lines('internal_links').map((link) => `- ${link}`), `Call to action: ${brief.cta}`].join('\n').slice(0, 8000);
}

async function saveBrief(context: ProjectContext, body: Extract<ItemRequest, { action: 'brief_save' }>): Promise<Response> {
  const found = await storedItem(context, body.generationId, BRIEF_LISTS, body.index);
  if (!found.ok) return found.response;
  const saved = await context.deps.store.insertSuggestion({ projectId: context.project.id, organizationId: context.project.organizationId,
    generationId: found.generation.id, kind: 'content_brief', actionType: null, pageKey: null, pageDisplay: null, currentValue: null,
    proposedValue: briefText(found.item), details: { ...found.item, sources: found.sources, model: found.generation.model,
      generated_at: found.generation.createdAt }, edited: false, actor: context.subject });
  return saved.ok ? jsonResponse({ success: true, id: saved.value }) : unavailable('save the brief');
}

async function createTask(context: ProjectContext, body: Extract<ItemRequest, { action: 'task_create' }>): Promise<Response> {
  const task = await taskFrom(context, body.from);
  if (!task.ok) return unavailable('load the task source');
  if (!task.value) return notFound('Task source');
  const created = await context.deps.store.createTask(context.project.id, task.value, context.subject);
  if (!created.ok) return unavailable('create the task');
  if (body.from.type === 'event') {
    // Idempotent: an existing task for this event is linked again without a second history entry.
    const linked = await context.deps.store.eventTaskCreated(context.project.id, body.from.eventId, created.value.id, context.subject);
    if (!linked.ok) return unavailable('link the task to the alert');
  }
  if (body.from.type === 'competitor') {
    // Idempotent: the opportunity records its task; a dismissed one is never converted (taskFrom returns null).
    const linked = await context.deps.store.competitorTaskCreated(context.project.id, body.from.key, created.value.id, context.subject);
    if (!linked.ok) return unavailable('link the task to the competitor opportunity');
  }
  if (body.from.type === 'recovery') {
    // Idempotent: the recommendation records its task; a dismissed one is never converted (taskFrom returns null).
    const linked = await context.deps.store.recoveryTaskCreated(context.project.id, body.from.updateId, body.from.key, created.value.id, context.subject);
    if (!linked.ok) return unavailable('link the task to the recovery recommendation');
  }
  return jsonResponse({ success: true, ...created.value });
}

export async function runItemAction(context: ProjectContext, body: ItemRequest): Promise<Response> {
  const store = context.deps.store;
  const projectId = context.project.id;
  switch (body.action) {
    case 'suggestions': {
      const list = await store.suggestions(projectId, body.pageKey ?? null);
      return list.ok ? jsonResponse({ success: true, suggestions: list.value }) : unavailable('load suggestions');
    }
    case 'suggestion_save':
      return saveSuggestion(context, body);
    case 'brief_save':
      return saveBrief(context, body);
    case 'suggestion_update':
    case 'suggestion_dismiss': {
      const changes = body.action === 'suggestion_update' ? { proposedValue: cleanOutput(body.proposed, 2000) } : { status: 'dismissed' as const };
      const updated = await store.updateSuggestion(projectId, body.id, changes, context.subject);
      if (!updated.ok) return unavailable('update the suggestion');
      return updated.value ? jsonResponse({ success: true }) : notFound('Suggestion');
    }
    case 'tasks': {
      const [list, executions] = await Promise.all([store.tasks(projectId), store.executions(projectId)]);
      if (!list.ok || !executions.ok) return unavailable('load tasks');
      // M6: executable tasks carry the execution view computed here; its state is the only label the UI uses.
      const byTask = new Map(executions.value.map((row) => [row.task_id, row]));
      return jsonResponse({ success: true, tasks: list.value.map((task) => ({ ...task, action_type: task.action_type ?? null,
        execution: task.action_type ? executionView({ status: String(task.status), completion_source: (task.completion_source ?? null) as string | null },
          byTask.get(String(task.id)) ?? null, context.subject) : null })) });
    }
    case 'task_events': {
      const events = await store.taskEvents(projectId, body.taskId);
      return events.ok ? jsonResponse({ success: true, events: events.value }) : unavailable('load task history');
    }
    case 'task_create':
      return createTask(context, body);
    case 'task_update': {
      const updated = await store.updateTask(projectId, body.id, body.changes, context.subject);
      if (updated.ok) return jsonResponse({ success: true });
      return updated.code === 'P0002' ? notFound('Task') : unavailable('update the task');
    }
    case 'task_transition': {
      const moved = await store.transitionTask(projectId, body.id, body.to, context.subject);
      if (moved.ok) return jsonResponse({ success: true, ...moved.value });
      if (moved.code === 'TS001') return failure(409, 'INVALID_TRANSITION', 'This status change is not allowed for the task.');
      return moved.code === 'P0002' ? notFound('Task') : unavailable('change the task status');
    }
  }
}
