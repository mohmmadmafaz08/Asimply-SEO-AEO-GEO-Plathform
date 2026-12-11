import type { Page, Route } from '@playwright/test';
import { aiReadAnswer, AT, generation, OUTPUTS, PAGE_KEY, recommendation } from './ai-routes';

// An editor's view of the AI features (test-only). The signed-in test user is a viewer, so the role in the membership
// response is changed in the browser, and seo-ai is answered by a small in-memory backend that remembers what was saved.
// Nothing reaches the AI provider, the Edge Functions or the database: the server's own rules are covered by
// tests/ai-handler.test.ts and supabase/tests/ai_intelligence_test.sql.

type Row = Record<string, unknown>;
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const uuid = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;

const brief = { title: 'How to choose running shoes', target_keyword: 'running shoes', intent: 'informational', audience: 'New runners',
  why_it_matters: 'People already search for it.', outline: ['Know your foot'], questions: ['Which size?'], internal_links: [], cta: 'See the range',
  how_to_verify: 'Check Search Console after publishing.', evidence: ['Q-cccccc'] };
const EDITOR_OUTPUTS: Record<string, Row> = {
  ...OUTPUTS,
  strategy: { ...OUTPUTS.strategy, briefs: [brief] },
  optimize: { page_intent: 'Compare running shoes', suggestions: [{ ...recommendation, kind: 'seo_title', current: 'Shoes', page_url: 'https://shop.example/',
    proposed: 'Running shoes for every distance', alternatives: ['Running shoes in Pune'], assumptions: [] }] },
  copilot: { answer: 'Start with the homepage description.', points: [{ text: 'It is missing.', evidence: ['P-aaaaaa'] }], next_steps: [], unavailable: [] },
};

/** Gives the signed-in test user another role in every organization, in this browser page only. */
export async function actAs(page: Page, role: 'editor' | 'owner') {
  await page.route('**/rest/v1/organization_members*', async (route: Route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    const rows = (await response.json()) as Row[];
    return route.fulfill({ response, json: rows.map((row) => ({ ...row, role })) });
  });
}

export async function serveEditorAi(page: Page, projectId: string, options: { generated?: string[] } = {}) {
  const generated = new Set(options.generated ?? []);
  const suggestions: Row[] = [];
  const tasks: Row[] = [];
  const events = new Map<string, Row[]>();
  const conversations = new Map<string, { title: string; messages: Row[] }>();
  const calls: string[] = [];
  let failNext: { code: string; message: string } | null = null;
  let serial = 1;

  const record = (id: string, event: string, from: unknown, to: unknown, source: unknown = null) => {
    const list = events.get(id) ?? [];
    list.push({ id: ++serial, event, from_status: from, to_status: to, completion_source: source, actor: 'user', created_at: AT });
    events.set(id, list);
  };
  const saved = (fields: Row) => {
    const id = uuid(++serial);
    suggestions.push({ id, action_type: null, page_key_hex: null, page_display: null, current_value: null, details: {}, status: 'saved', edited: false,
      created_at: AT, updated_at: AT, generation_id: null, ...fields });
    return { success: true, id };
  };
  const createTask = (from: Row) => {
    const id = uuid(++serial);
    const base: Row = from.type === 'manual' ? { title: from.title, action: from.action, priority: from.priority, horizon: from.horizon, source: 'manual' }
      : from.type === 'plan' ? { title: recommendation.title, action: recommendation.improvement, priority: 'high', horizon: 'now', source: 'ai_plan' }
      : { title: 'Apply the saved suggestion', action: 'Use the saved text.', priority: 'medium', horizon: 'week', source: 'suggestion' };
    tasks.push({ id, source_ref: null, rationale: null, evidence: [], page_display: null, page_key_hex: null, effort: null, dependencies: [], expected_outcome: null,
      verification_method: null, notes: null, status: 'suggested', completion_source: null, created_at: AT, updated_at: AT, status_changed_at: AT, ...base });
    record(id, 'created', null, 'suggested');
    return { success: true, id, created: true };
  };

  const actions: Record<string, (body: Row) => unknown> = {
    status: (body) => ({ ...(aiReadAnswer('status', body, 'stored') as Row), canGenerate: true }),
    latest: (body) => ({ success: true, generation: generated.has(String(body.kind)) ? generation(String(body.kind), EDITOR_OUTPUTS[String(body.kind)]) : null }),
    generate: (body) => {
      generated.add(String(body.kind));
      return { success: true, cached: false, generation: generation(String(body.kind), EDITOR_OUTPUTS[String(body.kind)]) };
    },
    ask: (body) => {
      const id = String(body.conversationId ?? uuid(++serial));
      const conversation = conversations.get(id) ?? { title: String(body.question), messages: [] };
      const answer = generation('copilot', EDITOR_OUTPUTS.copilot);
      const message = { payload: null, generationId: null, createdAt: AT };
      conversation.messages.push({ ...message, id: ++serial, role: 'user', content: body.question },
        { ...message, id: ++serial, role: 'assistant', content: 'Answer', payload: { ...answer.output, sources: answer.sources } });
      conversations.set(id, conversation);
      return { success: true, conversationId: id, cached: false, generation: answer };
    },
    conversations: () => ({ success: true, conversations: [...conversations].map(([id, item]) => ({ id, title: item.title, updatedAt: AT })) }),
    messages: (body) => {
      const id = String(body.conversationId);
      const item = conversations.get(id);
      return { success: true, conversation: { id, title: item?.title ?? '', updatedAt: AT }, messages: item?.messages ?? [] };
    },
    suggestions: (body) => ({ success: true, suggestions: suggestions.filter((item) => !body.pageKey || item.page_key_hex === body.pageKey) }),
    suggestion_save: (body) => saved({ kind: 'seo_title', action_type: 'set_seo_title', page_key_hex: PAGE_KEY, page_display: 'https://shop.example/', current_value: 'Shoes',
      proposed_value: body.proposed ?? 'Running shoes for every distance', edited: body.proposed !== undefined }),
    brief_save: () => saved({ kind: 'content_brief', proposed_value: brief.title }),
    suggestion_update: (body) => {
      Object.assign(suggestions.find((item) => item.id === body.id) ?? {}, { proposed_value: body.proposed, edited: true });
      return { success: true };
    },
    suggestion_dismiss: (body) => {
      suggestions.splice(suggestions.findIndex((item) => item.id === body.id), 1);
      return { success: true };
    },
    tasks: () => ({ success: true, tasks }),
    task_events: (body) => ({ success: true, events: events.get(String(body.taskId)) ?? [] }),
    task_create: (body) => createTask(body.from as Row),
    task_update: (body) => {
      Object.assign(tasks.find((item) => item.id === body.id) ?? {}, body.changes);
      record(String(body.id), 'edited', null, null);
      return { success: true };
    },
    task_transition: (body) => {
      const task = tasks.find((item) => item.id === body.id) ?? {};
      const completionSource = body.to === 'applied' ? 'manual' : null;
      record(String(body.id), 'status', task.status, body.to, completionSource);
      Object.assign(task, { status: body.to, completion_source: completionSource });
      return { success: true, status: body.to, completionSource };
    },
  };

  await page.route('**/functions/v1/seo-ai', async (route: Route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const body = (request.postDataJSON() ?? {}) as Row;
    const action = String(body.action);
    calls.push(action);
    if (body.projectId !== projectId || !actions[action]) return route.abort();
    if (failNext && ['generate', 'ask', 'suggestion_save'].includes(action)) {
      const error = failNext;
      failNext = null;
      return route.fulfill({ status: 429, headers: CORS, json: { success: false, error } });
    }
    return route.fulfill({ status: 200, headers: CORS, json: actions[action](body) });
  });
  return { calls, fail: (code: string, message: string) => { failNext = { code, message }; } };
}
