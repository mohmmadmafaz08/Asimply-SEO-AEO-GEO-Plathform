import { z } from 'zod';
import type { ApiResult } from '@/src/lib/types';
import { getSupabaseClient } from '@/src/lib/supabase/client';
import { apiErr, ok } from './client';
import {
  type AiGeneration, type AiKind, aiStatusSchema, type AiStatus, conversationSchema, generationSchema, messageSchema, OUTPUT_SCHEMAS,
  savedSuggestionSchema, taskEventSchema, taskSchema,
} from './aiSchemas';
import { uuidSchema } from './workspaceDataSchema';

// AI SEO Intelligence (seo-ai Edge Function). The server checks membership and role, enforces the daily limits and
// validates every AI answer; nothing is generated unless the user asks for it.

const errorSchema = z.object({ success: z.literal(false), error: z.object({ code: z.string(), message: z.string() }) });
const DIGEST = /^[0-9a-f]{64}$/;

async function invoke<T>(body: Record<string, unknown>, schema: z.ZodType<T>, fallback: string): Promise<ApiResult<T>> {
  if (!uuidSchema.safeParse(body.projectId).success) return apiErr('INVALID_PROJECT_ID', 'The project ID is invalid.', false);
  try {
    const { data, error } = await getSupabaseClient().functions.invoke('seo-ai', { body });
    if (error) {
      const context = (error as { context?: unknown }).context;
      if (context instanceof Response) {
        const parsed = errorSchema.safeParse(await context.clone().json().catch(() => null));
        if (parsed.success) return apiErr(parsed.data.error.code, parsed.data.error.message, context.status >= 500);
      }
      return apiErr('AI_REQUEST_FAILED', fallback);
    }
    const parsed = schema.safeParse(data);
    return parsed.success ? ok(parsed.data) : apiErr('INVALID_AI_RESPONSE', 'The AI service returned an invalid response.', false);
  } catch {
    return apiErr('AI_REQUEST_FAILED', fallback);
  }
}

const success = <T extends z.ZodRawShape>(shape: T) => z.object({ success: z.literal(true), ...shape });

/** A generation whose output is parsed with the schema of its kind. */
function typedGeneration<K extends AiKind>(kind: K) {
  return generationSchema.transform((value, context): AiGeneration<K> => {
    const output = OUTPUT_SCHEMAS[kind].safeParse(value.output);
    if (!output.success || value.kind !== kind) {
      context.addIssue({ code: 'custom', message: 'invalid AI output' });
      return z.NEVER;
    }
    return { ...value, output: output.data as AiGeneration<K>['output'] };
  });
}

export function getAiStatus(projectId: string): Promise<ApiResult<AiStatus>> {
  return invoke({ action: 'status', projectId }, aiStatusSchema.extend({ success: z.literal(true) }), 'Could not load the AI status.');
}

export type StoredKind = Exclude<AiKind, 'copilot'>;

/**
 * The subject of a stored result: a page key for optimize, an alert (performance event) id for event, an official update id for
 * recovery, none otherwise (competitive reads the project's own comparison).
 * Null when the subject is malformed for the kind.
 */
function subjectArgs(kind: StoredKind, subject: string | undefined): Record<string, string> | null {
  if (subject === undefined) return {};
  if (kind === 'competitive') return null;
  if (kind === 'event') return uuidSchema.safeParse(subject).success ? { eventId: subject } : null;
  if (kind === 'recovery') return uuidSchema.safeParse(subject).success ? { updateId: subject } : null;
  return DIGEST.test(subject) ? { pageKey: subject } : null;
}

export function getLatestGeneration<K extends StoredKind>(projectId: string, kind: K, subject?: string) {
  const args = subjectArgs(kind, subject);
  if (!args) return Promise.resolve(apiErr<{ generation: AiGeneration<K> | null }>('INVALID_SUBJECT', 'The page or alert is invalid.', false));
  return invoke({ action: 'latest', projectId, kind, ...args },
    success({ generation: typedGeneration(kind).nullable() }), 'Could not load the stored AI result.');
}

export function generate<K extends StoredKind>(projectId: string, kind: K, subject?: string) {
  const args = subjectArgs(kind, subject);
  if (!args) return Promise.resolve(apiErr<{ generation: AiGeneration<K>; cached: boolean }>('INVALID_SUBJECT', 'The page or alert is invalid.', false));
  return invoke({ action: 'generate', projectId, kind, ...args },
    success({ generation: typedGeneration(kind), cached: z.boolean() }), 'The AI request failed.');
}

export function askCopilot(projectId: string, question: string, conversationId: string | null) {
  const trimmed = question.trim();
  if (trimmed.length < 2 || trimmed.length > 1000) {
    return Promise.resolve(apiErr<never>('INVALID_QUESTION', 'Ask a question of 2 to 1,000 characters.', false));
  }
  return invoke({ action: 'ask', projectId, question: trimmed, ...(conversationId ? { conversationId } : {}) },
    success({ conversationId: z.string().uuid(), cached: z.boolean(), generation: typedGeneration('copilot') }), 'The Copilot could not answer.');
}

export function listConversations(projectId: string) {
  return invoke({ action: 'conversations', projectId }, success({ conversations: z.array(conversationSchema) }), 'Could not load conversations.');
}

export function getConversation(projectId: string, conversationId: string) {
  return invoke({ action: 'messages', projectId, conversationId }, success({ conversation: conversationSchema, messages: z.array(messageSchema) }),
    'Could not load the conversation.');
}

export function listSuggestions(projectId: string, pageKey?: string) {
  return invoke({ action: 'suggestions', projectId, ...(pageKey && DIGEST.test(pageKey) ? { pageKey } : {}) },
    success({ suggestions: z.array(savedSuggestionSchema) }), 'Could not load saved suggestions.');
}

export function saveSuggestion(projectId: string, generationId: string, index: number, proposed?: string) {
  return invoke({ action: 'suggestion_save', projectId, generationId, index, ...(proposed ? { proposed: proposed.trim() } : {}) },
    success({ id: z.string().uuid() }), 'Could not save the suggestion.');
}

export function saveBrief(projectId: string, generationId: string, index: number) {
  return invoke({ action: 'brief_save', projectId, generationId, index }, success({ id: z.string().uuid() }), 'Could not save the brief.');
}

export function updateSuggestion(projectId: string, id: string, proposed: string) {
  return invoke({ action: 'suggestion_update', projectId, id, proposed: proposed.trim() }, success({}), 'Could not update the suggestion.');
}

export function dismissSuggestion(projectId: string, id: string) {
  return invoke({ action: 'suggestion_dismiss', projectId, id }, success({}), 'Could not dismiss the suggestion.');
}

export function listTasks(projectId: string) {
  return invoke({ action: 'tasks', projectId }, success({ tasks: z.array(taskSchema) }), 'Could not load the Action Plan.');
}

export function listTaskEvents(projectId: string, taskId: string) {
  return invoke({ action: 'task_events', projectId, taskId }, success({ events: z.array(taskEventSchema) }), 'Could not load the task history.');
}

export type TaskSource =
  | { type: 'plan'; generationId: string; index: number }
  /** actionType (M6): a WordPress task to set this page's SEO title or meta description; the server checks the type. */
  | { type: 'recommendation'; id: string; actionType?: 'set_seo_title' | 'set_meta_description' }
  | { type: 'suggestion'; id: string }
  /** M6: a metadata.title.* or metadata.description.* audit finding becomes an executable task (server-side mapping). */
  | { type: 'finding'; findingId: string }
  /** M7: an investigation task built on the server from a performance event (alert); linked to the alert once. */
  | { type: 'event'; eventId: string }
  /** M8: a recovery recommendation of an assessed update (key: its stable item key); actionType only for a title or meta item. */
  | { type: 'recovery'; updateId: string; key: string; actionType?: 'set_seo_title' | 'set_meta_description' }
  /** M9: a competitor opportunity (key: its stable key). The task is always about the project's own website. */
  | { type: 'competitor'; key: string; actionType?: 'set_seo_title' | 'set_meta_description' }
  | { type: 'manual'; title: string; action: string; priority: 'high' | 'medium' | 'low'; horizon: 'now' | 'week' | 'month' };

const ITEM_KEY = /^[a-z0-9_:.-]{1,120}$/;

export function createTask(projectId: string, from: TaskSource) {
  if ((from.type === 'finding' && !uuidSchema.safeParse(from.findingId).success) || (from.type === 'event' && !uuidSchema.safeParse(from.eventId).success)
    || (from.type === 'recovery' && (!uuidSchema.safeParse(from.updateId).success || !ITEM_KEY.test(from.key)))
    || (from.type === 'competitor' && !ITEM_KEY.test(from.key))) {
    return Promise.resolve(apiErr<{ id: string; created: boolean }>('INVALID_SOURCE', 'The task source is invalid.', false));
  }
  return invoke({ action: 'task_create', projectId, from }, success({ id: z.string().uuid(), created: z.boolean() }), 'Could not add the task.');
}

export type TaskChanges = Partial<{ title: string; action: string; notes: string; priority: 'high' | 'medium' | 'low';
  effort: 'low' | 'medium' | 'high'; horizon: 'now' | 'week' | 'month' }>;

export function updateTask(projectId: string, id: string, changes: TaskChanges) {
  return invoke({ action: 'task_update', projectId, id, changes }, success({}), 'Could not update the task.');
}

export type TaskTarget = 'suggested' | 'in_progress' | 'applied' | 'rejected';

export function transitionTask(projectId: string, id: string, to: TaskTarget) {
  return invoke({ action: 'task_transition', projectId, id, to }, success({ status: z.string(), completionSource: z.string().nullable() }),
    'Could not change the task status.');
}
