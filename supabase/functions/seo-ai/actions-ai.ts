// Status, stored results, generation and the Copilot. Nothing is generated without an explicit request.
import { cleanInput } from '../_shared/ai/sanitize.ts';
import { generate, withStaleness, type ProjectContext } from './generate.ts';
import type { SeoAiRequest } from './handler.ts';
import { failure, jsonResponse, unavailable } from './responses.ts';
import { canEdit, type GenerationRecord } from './types.ts';

type AiRequest = Extract<SeoAiRequest, { action: 'status' | 'latest' | 'generate' | 'ask' | 'conversations' | 'messages' }>;

export function generationView(record: GenerationRecord & { stale?: boolean | null }) {
  return { id: record.id, kind: record.kind, output: record.output, sources: record.sources, provider: record.provider, model: record.model,
    promptVersion: record.promptVersion, evidenceAsOf: record.evidenceAsOf, createdAt: record.createdAt, finishedAt: record.finishedAt,
    rejectedItems: record.rejectedItems, stale: record.stale ?? null };
}

async function status(context: ProjectContext): Promise<Response> {
  const availability = context.deps.availability();
  const usage = await context.deps.store.usage(context.project.id);
  if (!usage.ok) return unavailable('load AI usage');
  let authorized: boolean | null = null;
  if (availability.status === 'ready') {
    const result = await context.deps.store.isAuthorized(context.project.id, availability.config);
    if (!result.ok) return unavailable('check the AI authorization');
    authorized = result.value;
  }
  return jsonResponse({
    success: true,
    availability: availability.status === 'ready'
      ? { status: 'ready', provider: availability.config.provider, model: availability.config.model, tier: availability.config.tier }
      : { status: availability.status, code: availability.code, reason: availability.reason },
    projectAuthorized: authorized,
    projectVerified: context.project.verificationStatus === 'verified' && !context.project.archived,
    usage: usage.value,
    canGenerate: canEdit(context.role),
  });
}

/** The subject of a stored result: the page for optimize, the event for event, the update for recovery, none otherwise. */
function subjectFor(kind: string, pageKey: string | undefined, eventId: string | undefined, updateId?: string): string | null {
  if (kind === 'event') return eventId ?? null;
  if (kind === 'recovery') return updateId ?? null;
  if (kind !== 'optimize') return '';
  return pageKey ?? null;
}

const SUBJECT_REQUIRED = (kind: string) => (kind === 'event' ? failure(400, 'EVENT_REQUIRED', 'An alert is required.')
  : kind === 'recovery' ? failure(400, 'UPDATE_REQUIRED', 'An algorithm update is required.') : failure(400, 'PAGE_REQUIRED', 'A page is required.'));

async function ask(context: ProjectContext, body: Extract<AiRequest, { action: 'ask' }>): Promise<Response> {
  const store = context.deps.store;
  const question = cleanInput(body.question, 1000);
  if (question.length < 2) return failure(400, 'INVALID_QUESTION', 'Ask a question about this project.');
  let conversationId = body.conversationId ?? null;
  let history: { role: 'user' | 'assistant'; content: string }[] = [];
  if (conversationId) {
    const conversation = await store.conversation(context.project.id, conversationId, context.subject);
    if (!conversation.ok) return unavailable('load the conversation');
    if (!conversation.value) return failure(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found.');
    const messages = await store.messages(conversationId, 6);
    if (!messages.ok) return unavailable('load the conversation');
    history = messages.value.map((message) => ({ role: message.role, content: cleanInput(message.content, 600) }));
  }
  const isNew = conversationId === null;
  const id = conversationId ?? crypto.randomUUID();
  const result = await generate(context, { kind: 'copilot', subjectKey: id, pageKey: null, question, history });
  if (!result.ok) return result.response;
  if (isNew) {
    const created = await store.createConversation(context.project, id, context.subject, question.slice(0, 120));
    if (!created.ok) return unavailable('save the conversation');
    conversationId = id;
  }
  const answer = typeof result.record.output?.answer === 'string' ? result.record.output.answer : 'No answer.';
  const savedQuestion = await store.addMessage(id, 'user', question, null, null);
  const payload = { ...result.record.output, sources: result.record.sources, model: result.record.model, createdAt: result.record.createdAt };
  const savedAnswer = savedQuestion.ok ? await store.addMessage(id, 'assistant', answer.slice(0, 4000), payload, result.record.id) : savedQuestion;
  if (!savedAnswer.ok) return unavailable('save the conversation');
  return jsonResponse({ success: true, conversationId: id, cached: result.cached, generation: generationView(result.record) });
}

export async function runAiAction(context: ProjectContext, body: AiRequest): Promise<Response> {
  const store = context.deps.store;
  switch (body.action) {
    case 'status':
      return status(context);
    case 'latest': {
      const subject = subjectFor(body.kind, body.pageKey, body.eventId, body.updateId);
      if (subject === null) return SUBJECT_REQUIRED(body.kind);
      const latest = await store.latest(context.project.id, body.kind, subject);
      if (!latest.ok) return unavailable('load the stored AI result');
      if (!latest.value) return jsonResponse({ success: true, generation: null });
      return jsonResponse({ success: true,
        generation: generationView(await withStaleness(context, latest.value, body.pageKey ?? null, body.eventId ?? null, body.updateId ?? null)) });
    }
    case 'generate': {
      const subject = subjectFor(body.kind, body.pageKey, body.eventId, body.updateId);
      if (subject === null) return SUBJECT_REQUIRED(body.kind);
      const result = await generate(context, { kind: body.kind, subjectKey: subject, pageKey: body.pageKey ?? null,
        eventId: body.kind === 'event' ? body.eventId ?? null : null, updateId: body.kind === 'recovery' ? body.updateId ?? null : null });
      if (!result.ok) return result.response;
      return jsonResponse({ success: true, cached: result.cached, generation: generationView({ ...result.record, stale: false }) });
    }
    case 'ask':
      return ask(context, body);
    case 'conversations': {
      const list = await store.conversations(context.project.id, context.subject);
      return list.ok ? jsonResponse({ success: true, conversations: list.value }) : unavailable('load conversations');
    }
    case 'messages': {
      const conversation = await store.conversation(context.project.id, body.conversationId, context.subject);
      if (!conversation.ok) return unavailable('load the conversation');
      if (!conversation.value) return failure(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found.');
      const messages = await store.messages(body.conversationId, 40);
      return messages.ok ? jsonResponse({ success: true, conversation: conversation.value, messages: messages.value })
        : unavailable('load the conversation');
    }
  }
}
