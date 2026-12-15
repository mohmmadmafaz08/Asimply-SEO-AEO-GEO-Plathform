// In-memory seo-ai store for handler tests. It mirrors the database rules the handler relies on: cache by input hash,
// in-flight detection, daily attempt limits (codes AI001/AI002) and the task transition table.
import type { GenerationRecord, Result, Role, SeoAiStore } from '../../supabase/functions/seo-ai/types.ts';

export const PROJECT = '11111111-1111-4111-8111-111111111111';
export const ORG = '22222222-2222-4222-8222-222222222222';

type Generation = GenerationRecord & { inputHash: string; attempts: number; inputTokens: number; outputTokens: number };

const TRANSITIONS = new Set(['suggested>in_progress', 'suggested>applied', 'suggested>rejected', 'in_progress>applied', 'in_progress>suggested',
  'in_progress>rejected', 'rejected>suggested']);

export function memoryStore(options: { role?: Role | null; authorized?: boolean; evidence?: unknown; projectLimit?: number; verified?: boolean;
  events?: Record<string, unknown>; updates?: Record<string, unknown>; recovery?: Record<string, { status: string; actionOverride: string | null }>;
  pageUrls?: Record<string, string>; comparison?: unknown;
  competitorItems?: Record<string, { item: unknown; status: string; actionOverride: string | null }> } = {}) {
  const generations: Generation[] = [];
  const eventLinks: { eventId: string; taskId: string }[] = [];
  const recoveryLinks: { updateId: string; key: string; taskId: string }[] = [];
  const competitorLinks: { key: string; taskId: string }[] = [];
  const tasks: Record<string, unknown>[] = [];
  const suggestions: Record<string, unknown>[] = [];
  const conversations: { id: string; userId: string; title: string }[] = [];
  const messages: { conversationId: string; role: 'user' | 'assistant'; content: string }[] = [];
  const ok = <T>(value: T): Result<T> => ({ ok: true, value });
  const used = () => generations.reduce((sum, row) => sum + row.attempts, 0);
  const limit = options.projectLimit ?? 10;
  let counter = 0;
  const nextId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;

  const store: SeoAiStore = {
    loadProject: async (id) => ok(id === PROJECT ? { id, organizationId: ORG, verificationStatus: options.verified === false ? 'pending' : 'verified',
      archived: false } : null),
    loadRole: async () => ok(options.role === undefined ? 'editor' : options.role),
    isAuthorized: async () => ok(options.authorized ?? true),
    evidence: async () => ok(options.evidence),
    usage: async () => ok({ usedProject: used(), projectLimit: limit, usedOrg: used(), orgLimit: 20 }),
    reserve: async (input) => {
      const live = generations.find((row) => row.kind === input.kind && row.subjectKey === input.subjectKey && row.inputHash === input.inputHash
        && row.status !== 'failed');
      if (live) return ok({ status: live.status === 'succeeded' ? 'cached' as const : 'in_flight' as const, id: live.id });
      if (used() >= limit) return { ok: false, code: 'AI001' };
      const id = nextId();
      generations.push({ id, kind: input.kind, subjectKey: input.subjectKey, status: 'pending', output: null, sources: [],
        evidenceDigest: input.evidenceDigest, evidenceAsOf: input.evidenceAsOf, promptVersion: input.promptVersion, provider: input.provider,
        model: input.model, rejectedItems: 0, errorCode: null, createdAt: new Date().toISOString(), finishedAt: null, inputHash: input.inputHash,
        attempts: 1, inputTokens: 0, outputTokens: 0 });
      return ok({ status: 'reserved' as const, id });
    },
    reserveRetry: async (id) => {
      const row = generations.find((entry) => entry.id === id)!;
      if (used() >= limit) return { ok: false, code: 'AI001' };
      row.attempts += 1;
      return ok(null);
    },
    finish: async (id, output, sources, rejected, inputTokens, outputTokens) => {
      Object.assign(generations.find((row) => row.id === id)!, { status: 'succeeded', output, sources, rejectedItems: rejected, inputTokens, outputTokens });
      return ok(null);
    },
    fail: async (id, code, inputTokens, outputTokens) => {
      Object.assign(generations.find((row) => row.id === id)!, { status: 'failed', errorCode: code, inputTokens, outputTokens });
      return ok(null);
    },
    generation: async (_projectId, id) => ok(generations.find((row) => row.id === id) ?? null),
    latest: async (_projectId, kind, subjectKey) => ok(generations.filter((row) => row.kind === kind && row.subjectKey === subjectKey
      && row.status === 'succeeded').at(-1) ?? null),
    createConversation: async (_project, id, userId, title) => { conversations.push({ id, userId, title }); return ok(null); },
    conversation: async (_projectId, id, userId) => {
      const found = conversations.find((row) => row.id === id && row.userId === userId);
      return ok(found ? { id: found.id, title: found.title, updatedAt: '2026-12-10T00:00:00Z' } : null);
    },
    conversations: async (_projectId, userId) => ok(conversations.filter((row) => row.userId === userId)
      .map((row) => ({ id: row.id, title: row.title, updatedAt: '2026-12-10T00:00:00Z' }))),
    messages: async (conversationId) => ok(messages.filter((row) => row.conversationId === conversationId).map((row, index) => ({ id: index,
      role: row.role, content: row.content, payload: null, generationId: null, createdAt: '2026-12-10T00:00:00Z' }))),
    addMessage: async (conversationId, role, content) => { messages.push({ conversationId, role, content }); return ok(null); },
    suggestions: async () => ok(suggestions.filter((row) => row.status === 'saved')),
    insertSuggestion: async (input) => { const id = nextId(); suggestions.push({ id, status: 'saved', ...input, kind: input.kind,
      proposed_value: input.proposedValue, page_display: input.pageDisplay, page_key_hex: input.pageKey }); return ok(id); },
    updateSuggestion: async (_projectId, id, changes) => {
      const row = suggestions.find((entry) => entry.id === id && entry.status === 'saved');
      if (!row) return ok(false);
      if (changes.proposedValue) Object.assign(row, { proposed_value: changes.proposedValue, edited: true });
      if (changes.status) row.status = changes.status;
      return ok(true);
    },
    suggestion: async (_projectId, id) => ok(suggestions.find((row) => row.id === id) ?? null),
    recommendation: async () => ok(null),
    tasks: async () => ok(tasks),
    executions: async () => ok([]),
    finding: async () => ok(null),
    pageUrl: async (_projectId, pageKey) => ok(options.pageUrls?.[pageKey] ?? null),
    taskEvents: async () => ok([]),
    createTask: async (_projectId, task) => {
      const existing = tasks.find((row) => row.source_ref && row.source_ref === task.source_ref && row.status !== 'rejected');
      if (existing) return ok({ id: String(existing.id), created: false });
      const id = nextId();
      tasks.push({ id, status: 'suggested', completion_source: null, ...task });
      return ok({ id, created: true });
    },
    event: async (_projectId, eventId) => ok(options.events?.[eventId] ?? null),
    eventTaskCreated: async (_projectId, eventId, taskId) => {
      if (!eventLinks.some((link) => link.eventId === eventId && link.taskId === taskId)) eventLinks.push({ eventId, taskId });
      return ok(null);
    },
    updateEvidence: async (_projectId, updateId) => ok(options.updates?.[updateId] ?? null),
    recoveryState: async (_projectId, updateId, key) => ok(options.recovery?.[`${updateId}:${key}`] ?? null),
    recoveryTaskCreated: async (_projectId, updateId, key, taskId) => {
      if (!recoveryLinks.some((link) => link.key === key && link.taskId === taskId)) recoveryLinks.push({ updateId, key, taskId });
      return ok(null);
    },
    competitorEvidence: async () => ok(options.comparison ?? null),
    competitorOpportunity: async (_projectId, key) => ok(options.competitorItems?.[key] ?? null),
    competitorTaskCreated: async (_projectId, key, taskId) => {
      if (!competitorLinks.some((link) => link.key === key && link.taskId === taskId)) competitorLinks.push({ key, taskId });
      return ok(null);
    },
    updateTask: async () => ok(null),
    transitionTask: async (_projectId, id, to) => {
      const task = tasks.find((row) => row.id === id);
      if (!task) return { ok: false, code: 'P0002' };
      const allowed = TRANSITIONS.has(`${task.status}>${to}`) || (task.status === 'applied' && to === 'in_progress' && task.completion_source === 'manual');
      if (!allowed) return { ok: false, code: 'TS001' };
      Object.assign(task, { status: to, completion_source: to === 'applied' ? 'manual' : null });
      return ok({ status: to, completionSource: to === 'applied' ? 'manual' : null });
    },
  };
  return { store, generations, tasks, suggestions, messages, eventLinks, recoveryLinks, competitorLinks };
}
