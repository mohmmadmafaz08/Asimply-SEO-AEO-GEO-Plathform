import type { Page, Route } from '@playwright/test';

// Answers the seo-ai Edge Function's read actions with synthetic fixtures (test-only). Nothing reaches the AI provider
// or the database. Any action that would generate, ask or write is refused (aborted) and recorded, so a spec fails if
// the UI ever sends one for a viewer. Scenarios: stored (results exist), empty (nothing generated yet), disabled (AI
// not configured on the server), error (the function fails).

export type AiScenario = 'stored' | 'empty' | 'disabled' | 'error';

export const AI_READS = new Set(['status', 'latest', 'conversations', 'messages', 'suggestions', 'tasks', 'task_events']);
export const PAGE_KEY = 'a'.repeat(64);
const QUERY_KEY = 'c'.repeat(64);
export const AT = '2026-12-10T18:14:42.000Z';

const sources = [
  { ref: 'B1', type: 'business', label: 'Business context', asOf: AT, link: { kind: 'business_context' } },
  { ref: 'P-aaaaaa', type: 'page', label: 'Page https://shop.example/', asOf: AT, link: { kind: 'seo_page', key: PAGE_KEY } },
  { ref: 'Q-cccccc', type: 'query', label: 'Query “running shoes”', asOf: AT, link: { kind: 'seo_query', key: QUERY_KEY } },
  { ref: 'T1', type: 'search_totals', label: 'Search Console totals, last 28 days', asOf: AT, link: { kind: 'seo_performance' } },
];

export const recommendation = {
  title: 'Write a meta description for the homepage', priority: 'high', basis: 'observed', affected: 'P-aaaaaa', evidence: ['P-aaaaaa'],
  problem: 'The homepage has no meta description.',
  why_it_matters: 'Searchers comparing running shoe shops see an excerpt chosen by Google instead of your offer.',
  improvement: 'Add a description that names the shop, its range and delivery area.',
  how_to_implement: 'In your CMS, open the homepage SEO settings and paste the description.',
  how_to_verify: 'Re-run the Website Audit and confirm the missing-description finding is gone.',
};
const validation = { rejected: 1, removedSentences: 1, relabelled: 0, problems: { unsupported_figure: 1 }, withheld: [] };
const limitations = ['Search Console data covers 28 days; no previous period is available.'];

export function generation(kind: string, output: Record<string, unknown>) {
  return { id: '11111111-1111-4111-8111-111111111111', kind, output: { ...output, validation, limitations }, sources, provider: 'gemini',
    model: 'test-model', promptVersion: 'ai-v2', evidenceAsOf: AT, createdAt: AT, finishedAt: AT, rejectedItems: 1, stale: false };
}

export const OUTPUTS: Record<string, Record<string, unknown>> = {
  summary: {
    headline: 'A focused running shoe shop whose homepage does not yet explain its offer to searchers.',
    overview: 'The audit found missing descriptions on key pages (P-aaaaaa), while Search Console shows early impressions (T1).',
    overview_refs: ['P-aaaaaa', 'T1'],
    visibility: { statement: 'The site appeared in Google search results, mostly for “running shoes” (Q-cccccc).', evidence: ['T1', 'Q-cccccc'] },
    strengths: [{ text: 'The business context names a clear product range.', evidence: ['B1'] }],
    priorities: [recommendation],
    missing_data: ['A longer Search Console history would show trends.'],
  },
  plan: { tasks: [{ ...recommendation, horizon: 'now', effort: 'low', expected_outcome: 'Search results show your own description.', dependencies: [] }] },
  strategy: {
    keywords: [
      { phrase: 'running shoes', source: 'measured', intent: 'commercial', service: 'Running shoes', target_page: 'P-aaaaaa', rationale: 'Observed in Search Console.', evidence: ['Q-cccccc'] },
      { phrase: 'trail running shoes pune', source: 'ai_suggested', intent: 'commercial', service: 'Trail shoes', target_page: '', rationale: 'Matches the product range in the business context.', evidence: ['B1'] },
    ],
    clusters: [],
    briefs: [],
  },
};

const tasks = [
  { id: '22222222-2222-4222-8222-222222222222', source: 'ai_plan', source_ref: '11111111-1111-4111-8111-111111111111:0',
    title: 'Write a meta description for the homepage', action: 'Add a description that names the shop, its range and delivery area.',
    rationale: recommendation.why_it_matters, evidence: [], page_display: 'https://shop.example/', page_key_hex: PAGE_KEY, priority: 'high',
    effort: 'low', horizon: 'now', dependencies: [], expected_outcome: 'Search results show your own description.',
    verification_method: recommendation.how_to_verify, notes: null, status: 'applied', completion_source: 'manual', created_at: AT,
    updated_at: AT, status_changed_at: AT },
  { id: '33333333-3333-4333-8333-333333333333', source: 'manual', source_ref: null, title: 'Add size guide links to product pages',
    action: 'Link each product page to the size guide.', rationale: null, evidence: [], page_display: null, page_key_hex: null,
    priority: 'medium', effort: null, horizon: 'week', dependencies: [], expected_outcome: null, verification_method: null, notes: null,
    status: 'in_progress', completion_source: null, created_at: AT, updated_at: AT, status_changed_at: AT },
];

function status(scenario: AiScenario) {
  const availability = scenario === 'disabled'
    ? { status: 'disabled', code: 'AI_DISABLED', reason: 'AI features are not configured on this server.' }
    : { status: 'ready', provider: 'gemini', model: 'test-model', tier: 'unpaid' };
  return { success: true, availability, projectAuthorized: true, projectVerified: true,
    usage: { usedProject: 3, projectLimit: 10, usedOrg: 3, orgLimit: 20 }, canGenerate: false };
}

/** The fixture answer to one read action (also the default answer of support.ts: AI not configured, nothing stored). */
export function aiReadAnswer(action: string, body: Record<string, unknown>, scenario: AiScenario): unknown {
  const stored = scenario === 'stored';
  switch (action) {
    case 'status': return status(scenario);
    case 'latest': return { success: true, generation: stored && OUTPUTS[String(body.kind)] ? generation(String(body.kind), OUTPUTS[String(body.kind)]) : null };
    case 'conversations': return { success: true, conversations: [] };
    case 'suggestions': return { success: true, suggestions: [] };
    case 'tasks': return { success: true, tasks: stored ? tasks : [] };
    case 'task_events': return { success: true, events: [
      { id: 1, event: 'created', from_status: null, to_status: 'suggested', completion_source: null, actor: 'user', created_at: AT },
      { id: 2, event: 'status', from_status: 'suggested', to_status: 'applied', completion_source: 'manual', actor: 'user', created_at: AT },
    ] };
    default: return { success: false, error: { code: 'NOT_FOUND', message: 'Not found.' } };
  }
}

export async function serveAiFixtures(page: Page, projectId: string, scenario: AiScenario) {
  const refused: string[] = [];
  const handler = async (route: Route) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
    const action = String(body.action);
    if (!AI_READS.has(action) || body.projectId !== projectId) {
      refused.push(action);
      return route.abort();
    }
    if (scenario === 'error') {
      return route.fulfill({ status: 500, contentType: 'application/json', headers: cors,
        body: JSON.stringify({ success: false, error: { code: 'INTERNAL_ERROR', message: 'The AI service failed.' } }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(aiReadAnswer(action, body, scenario)) });
  };
  await page.route('**/functions/v1/seo-ai', handler);
  return { refused, stop: () => page.unroute('**/functions/v1/seo-ai', handler) };
}
