import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AiConfig } from '../supabase/functions/_shared/ai/config.ts';
import { causeAttribution } from '../supabase/functions/_shared/ai/claims.ts';
import { buildEvidence } from '../supabase/functions/_shared/ai/evidence.ts';
import { rawEvidenceSchema } from '../supabase/functions/_shared/ai/evidence-schema.ts';
import { addEventEvidence, rawEventSchema } from '../supabase/functions/_shared/ai/event-evidence.ts';
import { PROMPT_VERSION } from '../supabase/functions/_shared/ai/prompts.ts';
import type { AiRequest } from '../supabase/functions/_shared/ai/provider.ts';
import { eventSchema } from '../supabase/functions/_shared/ai/schemas.ts';
import { validateEvent } from '../supabase/functions/_shared/ai/validate-event.ts';
import { handleSeoAi } from '../supabase/functions/seo-ai/handler.ts';
import type { SeoAiDeps } from '../supabase/functions/seo-ai/types.ts';
import { rawEvidence } from './helpers/ai-evidence.ts';
import { memoryStore, PROJECT } from './helpers/ai-store.ts';

const CONFIG: AiConfig = { provider: 'gemini', tier: 'unpaid', apiKey: 'k', model: 'gemini-test', endpoint: 'http://localhost', timeoutMs: 5000 };
const EVENT_ID = '33333333-3333-4333-8333-333333333333';
const PAGE = 'a'.repeat(64);

const EVENT = {
  id: EVENT_ID, scope: 'page', metric: 'clicks', direction: 'decline', query: null, page: 'https://example.com/pricing?ref=***', page_key: PAGE,
  severity: 'high', severity_basis: 'Clicks declined. High: a change of 62% (at least 50%).', persistence: 'this_week', status: 'new',
  current_start: '2026-11-23', current_end: '2026-11-29', baseline_start: '2026-11-16', baseline_end: '2026-11-22',
  previous_value: 280, current_value: 105, absolute_change: -175, relative_change: -0.625, days_consistent: 7, data_as_of: '2026-11-29',
  first_detected_at: '2026-12-01T10:00:00Z',
  evidence: {
    rule: 'Clicks changed by at least 25% and at least 5 clicks against the previous 7 days, on at least 5 of 7 days compared with the same weekday.',
    baseline: 'The baseline is 2026-11-16 to 2026-11-22.',
    queries: [{ side: 'decline', label: 'pricing plans', key: 'b'.repeat(64), page_key: null,
      current: { clicks: 20, impressions: 900, ctr: 0.0222, position: 6.1 }, previous: { clicks: 140, impressions: 1000, ctr: 0.14, position: 3.2 } }],
    website_changes: [{ task_id: '44444444-4444-4444-8444-444444444444', title: 'Set the SEO title', action_type: 'set_seo_title', event: 'applied',
      page: 'https://example.com/pricing', at: '2026-11-22T09:00:00Z' }],
    steps: ['Review the website changes Asimply recorded in this period and check whether their timing matches the change.'],
    inspections: [], findings: [], pages: [], devices: [], countries: [],
  },
};

const ANSWER = {
  what_happened: 'Clicks to the pricing page fell from 280 to 105, a 62.5% decline. The decline was caused by the Google core update.',
  what_happened_refs: ['E1'],
  timing: 'Between 2026-11-23 and 2026-11-29, compared with the week before.',
  affected: [{ text: 'The query "pricing plans" lost most clicks: 140 to 20.', evidence: ['EC1'] }],
  evidence_points: [
    { text: 'The SEO title of the page was changed on 2026-11-22.', evidence: ['EW1'] },
    { text: 'Competitors now outrank the page.', evidence: ['E1'] },
    { text: 'Clicks fell 431 percent.', evidence: ['E1'] },
  ],
  possible_explanations: [
    { explanation: 'The new SEO title may match "pricing plans" less closely.', how_to_check: 'Compare the old and new titles with the query.', evidence: ['EW1', 'EC1'] },
    { explanation: 'A Google algorithm update hit the site.', how_to_check: 'None.', evidence: ['E1'] },
  ],
  next_steps: [{ title: 'Review the new SEO title', problem: 'CTR for "pricing plans" fell from 0.14 to 0.0222.', why_it_matters: 'The pricing page brings enquiries.',
    improvement: 'Restore wording that names pricing plans.', affected: 'EC1', evidence: ['EC1', 'EW1'], how_to_implement: 'Edit the title in WordPress.',
    how_to_verify: 'Check CTR for the query after the next synchronizations.', basis: 'measured', priority: 'high' }],
  unknowns: ['Whether Google changed how it ranks this query is not visible to Asimply.'],
};

function eventEvidence() {
  const evidence = buildEvidence(rawEvidenceSchema.parse(rawEvidence()));
  addEventEvidence(evidence, rawEventSchema.parse(EVENT));
  return evidence;
}

test('event evidence: the event, its contributors and recorded website changes become referenced, measured items', () => {
  const evidence = eventEvidence();
  const e1 = evidence.byRef.get('E1')!;
  assert.equal(e1.type, 'performance_event');
  assert.deepEqual(e1.link, { kind: 'seo_event', id: EVENT_ID });
  assert.equal(e1.data.percent_change, -62.5);
  assert.equal(evidence.byRef.get('EC1')!.type, 'event_contributor');
  assert.deepEqual(evidence.byRef.get('EC1')!.link, { kind: 'seo_query', key: 'b'.repeat(64) });
  assert.equal(evidence.byRef.get('EW1')!.type, 'website_change');
  assert.ok(evidence.numbers.has('62.5') && evidence.numbers.has('175'), 'unsigned figures of the change may be quoted');
});

test('event evidence: breakdowns stored as null (no device or country data) parse as empty lists', () => {
  const parsed = rawEventSchema.safeParse({ ...EVENT, evidence: { ...EVENT.evidence, devices: null, countries: null, pages: null } });
  assert.equal(parsed.success, true);
  assert.deepEqual(parsed.success && [parsed.data.evidence.devices, parsed.data.evidence.countries, parsed.data.evidence.pages], [[], [], []]);
});

test('cause attribution: unhedged causes and unobservable external causes are not facts', () => {
  assert.equal(causeAttribution('The decline was caused by the Google core update.'), 'cause_attribution');
  assert.equal(causeAttribution('Competitors now outrank the page.'), 'cause_attribution');
  assert.equal(causeAttribution('Clicks fell because impressions fell.'), 'cause_attribution');
  assert.equal(causeAttribution('A Google update may have affected this query; check the Search Console status page.'), null);
  assert.equal(causeAttribution('Clicks fell from 280 to 105.'), null);
});

test('event validation: facts stay, causes stated as fact and unsupported figures are removed, hypotheses must be hedged', () => {
  const checked = validateEvent(eventSchema.parse(ANSWER), eventEvidence(), 'E1');
  const output = checked.output;
  assert.equal(output.what_happened, 'Clicks to the pricing page fell from 280 to 105, a 62.5% decline.');
  assert.deepEqual(output.evidence_points.map((point) => point.text), ['The SEO title of the page was changed on 2026-11-22.']);
  assert.equal(output.possible_explanations.length, 1);
  assert.match(output.possible_explanations[0].explanation, /may match/);
  assert.equal(output.next_steps.length, 1);
  assert.equal(output.next_steps[0].basis, 'measured');
  assert.equal(output.unknowns.length, 1);
  assert.ok((output.validation.problems.cause_attribution ?? 0) >= 3);
  assert.equal(output.validation.problems.unsupported_figure, 1);
  assert.ok(output.validation.withheld.some((entry) => entry.reason === 'a cause stated as fact'));
  assert.ok(checked.sources.some((source) => source.ref === 'E1'), 'the event is always a source');
});

function harness(role: 'editor' | 'viewer' = 'editor') {
  const memory = memoryStore({ role, evidence: rawEvidence(), events: { [EVENT_ID]: EVENT } });
  const prompts: AiRequest[] = [];
  const deps: SeoAiDeps = {
    authenticate: async () => ({ ok: true, subject: 'user_1' }),
    availability: () => ({ status: 'ready', config: CONFIG }),
    provider: () => ({ name: 'fake', model: 'gemini-test', generate: async (request) => {
      prompts.push(request);
      return { text: JSON.stringify(ANSWER), inputTokens: 100, outputTokens: 50, model: 'gemini-test' };
    } }),
    store: memory.store,
    log: () => undefined,
  };
  const call = async (body: Record<string, unknown>) => {
    const response = await handleSeoAi(new Request('http://localhost/seo-ai', { method: 'POST', headers: { authorization: 'Bearer good' },
      body: JSON.stringify({ projectId: PROJECT, ...body }) }), deps);
    return { status: response.status, body: await response.json() as Record<string, any> };
  };
  return { call, memory, prompts };
}

test('AI explanation of an event: needs the event, sends it as the subject, validates and caches per event', async () => {
  const h = harness();
  assert.equal((await h.call({ action: 'generate', kind: 'event' })).body.error.code, 'EVENT_REQUIRED');
  const missing = await h.call({ action: 'generate', kind: 'event', eventId: '99999999-9999-4999-8999-999999999999' });
  assert.deepEqual([missing.status, missing.body.error.code], [404, 'EVENT_NOT_FOUND']);
  assert.equal(h.prompts.length, 0, 'nothing is sent for an unknown event');
  const result = await h.call({ action: 'generate', kind: 'event', eventId: EVENT_ID });
  assert.equal(result.status, 200);
  assert.match(h.prompts[0].prompt, /SUBJECT EVENT\nThe evidence item with ref E1\./);
  assert.match(h.prompts[0].prompt, /Never state a cause as fact/);
  assert.equal(result.body.generation.promptVersion, PROMPT_VERSION);
  assert.equal(PROMPT_VERSION, 'ai-v4');
  assert.equal(result.body.generation.output.possible_explanations.length, 1);
  const latest = await h.call({ action: 'latest', kind: 'event', eventId: EVENT_ID });
  assert.equal(latest.body.generation.id, result.body.generation.id);
  assert.equal(latest.body.generation.stale, false);
  assert.equal((await h.call({ action: 'generate', kind: 'event', eventId: EVENT_ID })).body.cached, true);
  assert.equal((await harness('viewer').call({ action: 'generate', kind: 'event', eventId: EVENT_ID })).status, 403);
});

test('a task from an event: built on the server, manual, deduplicated and linked to the alert once', async () => {
  const h = harness();
  const created = await h.call({ action: 'task_create', from: { type: 'event', eventId: EVENT_ID } });
  assert.equal(created.body.created, true);
  const task = h.memory.tasks[0];
  assert.equal(task.source, 'performance_event');
  assert.equal(task.source_ref, EVENT_ID);
  assert.equal(task.priority, 'high');
  assert.equal(task.horizon, 'now');
  assert.equal(task.action_type, undefined, 'never a website write');
  assert.equal(task.page_key, PAGE);
  assert.match(String(task.title), /^Investigate: clicks declined for https:\/\/example\.com\/pricing/);
  assert.match(String(task.action), /1\. Review the website changes/);
  assert.match(String(task.rationale), /The cause is not known/);
  const again = await h.call({ action: 'task_create', from: { type: 'event', eventId: EVENT_ID } });
  assert.equal(again.body.created, false);
  assert.equal(h.memory.eventLinks.length, 1);
  const unknown = await h.call({ action: 'task_create', from: { type: 'event', eventId: '99999999-9999-4999-8999-999999999999' } });
  assert.equal(unknown.status, 404);
  assert.equal((await h.call({ action: 'task_create', from: { type: 'event', eventId: EVENT_ID, title: 'x' } })).status, 400,
    'task text is never taken from the browser');
});
