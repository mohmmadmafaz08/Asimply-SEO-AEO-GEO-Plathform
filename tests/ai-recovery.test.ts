import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AiConfig } from '../supabase/functions/_shared/ai/config.ts';
import { recoveryAttribution } from '../supabase/functions/_shared/ai/claims.ts';
import { buildEvidence } from '../supabase/functions/_shared/ai/evidence.ts';
import { rawEvidenceSchema } from '../supabase/functions/_shared/ai/evidence-schema.ts';
import type { AiRequest } from '../supabase/functions/_shared/ai/provider.ts';
import { recoverySchema } from '../supabase/functions/_shared/ai/schemas.ts';
import { addUpdateEvidence, rawUpdateSchema } from '../supabase/functions/_shared/ai/update-evidence.ts';
import { validateRecovery } from '../supabase/functions/_shared/ai/validate-recovery.ts';
import { handleSeoAi } from '../supabase/functions/seo-ai/handler.ts';
import type { SeoAiDeps } from '../supabase/functions/seo-ai/types.ts';
import { rawEvidence } from './helpers/ai-evidence.ts';
import { memoryStore, PROJECT } from './helpers/ai-store.ts';

const CONFIG: AiConfig = { provider: 'gemini', tier: 'unpaid', apiKey: 'k', model: 'gemini-test', endpoint: 'http://localhost', timeoutMs: 5000 };
const UPDATE_ID = '55555555-5555-4555-8555-555555555555';
const PAGE = 'a'.repeat(64);
const PAGE_KEY16 = PAGE.slice(0, 16);

const UPDATE_DOC = {
  update: { id: UPDATE_ID, kind: 'core_update', title: 'November 2026 core update', summary: 'Released the November 2026 core update.',
    status: 'completed', start_date: '2026-11-10', end_date: '2026-11-24', source_url: 'https://status.search.google.com/incidents/WLxcJyC6jMWMfryxsKMc',
    docs_url: 'https://developers.google.com/search/updates/core-updates', revision: 1 },
  assessment: {
    outcome: 'decline', stage: 'final', detail: 'Material change: clicks declined, CTR declined.', engine_version: 'impact-v2', data_through: '2026-12-26',
    baseline_start: '2026-10-13', baseline_end: '2026-11-09', rollout_start: '2026-11-10', rollout_end: '2026-11-24', post_start: '2026-11-25',
    post_end: '2026-12-22', window_days: 28, update_revision: 1, assessed_at: '2026-12-27T00:00:00Z',
    result: {
      headline: { clicks: { previous: 1500, current: 900, absolute: -600, relative: -0.4 }, impressions: { previous: 60000, current: 58000, absolute: -2000, relative: -0.0333 },
        ctr: null, position: null },
      method: '28 final days after the rollout against the 28 days before it began.',
      limitations: ['The assessment shows what changed around the update, not why.'],
      contributors: { pages: [{ side: 'decline', label: 'https://example.com/pricing', key: PAGE, page_key: PAGE, material: true,
        current: { clicks: 150, impressions: 9000, ctr: null, position: 6 }, previous: { clicks: 400, impressions: 9100, ctr: null, position: 5 } }], queries: [] },
      investigation: { items: [{ key: 'update-timing', category: 'external_demand', level: 'possible', title: 'The change coincides with the November 2026 core update',
        detail: 'Windows before and after.', source: 'Google Search Status Dashboard', limitations: 'Timing alone does not confirm a relation.' }] },
      recovery: { items: [
        { key: `ctr:${PAGE_KEY16}`, group: 'short_term', title: 'Improve how https://example.com/pricing appears in results', problem: 'Clicks fell from 400 to 150 while impressions held steady.',
          page: 'https://example.com/pricing', page_key: PAGE, query: null, evidence: ['page-decline'], action: 'Rewrite the SEO title and meta description.',
          priority: 'high', priority_rationale: 'Largest loss.', effort: 'low', dependencies: [], verification: 'Asimply re-reads the live page.',
          limitations: 'Not guaranteed.', action_types: ['set_seo_title', 'set_meta_description'] },
        { key: 'manual-actions', group: 'immediate', title: 'Check Manual actions and Security issues in Search Console', problem: 'Asimply cannot see manual actions.',
          page: null, page_key: null, query: null, evidence: ['not-measured'], action: 'Open Search Console.', priority: 'medium', priority_rationale: 'Quick.',
          effort: 'low', dependencies: [], verification: 'Both reports show no issues.', limitations: 'A check.', action_types: [] },
      ] },
    },
  },
};

const ANSWER = {
  summary: 'Clicks fell from 1500 to 900 (40%) in the 28 days after the November 2026 core update. The core update penalized the site.',
  summary_refs: ['A1'],
  facts: [
    { text: 'The pricing page lost clicks: 400 to 150.', evidence: ['UC1'] },
    { text: 'Competitors gained the clicks the site lost.', evidence: ['A1'] },
    { text: 'The core update targeted thin pages.', evidence: ['U1'] },
  ],
  hypotheses: [
    { hypothesis: 'The pricing page title may describe the page less clearly than other results.', how_to_check: 'Compare the title with the main queries.', evidence: ['UC1'] },
    { hypothesis: 'The site lost rankings due to the update.', how_to_check: 'None.', evidence: ['A1'] },
  ],
  actions: [
    { title: 'Rewrite the pricing page title', action: 'Draft a clearer SEO title and meta description.', why: 'Impressions held while clicks fell.',
      verification: 'Asimply confirms the live page shows the approved text.', priority: 'high', evidence: ['RI1'] },
    { title: 'Wait', action: 'Traffic will recover within 3 weeks after the next core update.', why: 'Recovery.', verification: 'Clicks.', priority: 'low', evidence: ['A1'] },
    { title: 'Grow leads', action: 'This will bring 20 more leads.', why: 'Revenue.', verification: 'Sales.', priority: 'low', evidence: [] },
  ],
  cannot_tell: ['Asimply has no competitor or backlink data.'],
};

function updateEvidence() {
  const evidence = buildEvidence(rawEvidenceSchema.parse(rawEvidence()));
  addUpdateEvidence(evidence, rawUpdateSchema.parse(UPDATE_DOC));
  return evidence;
}

test('update evidence: the official update, the assessment, contributors, investigation and recovery items are referenced', () => {
  const evidence = updateEvidence();
  assert.equal(evidence.byRef.get('U1')!.type, 'search_update');
  assert.deepEqual(evidence.byRef.get('U1')!.link, { kind: 'seo_update', id: UPDATE_ID });
  assert.equal(evidence.byRef.get('A1')!.data.clicks_percent_change, -40);
  assert.equal(evidence.byRef.get('UC1')!.type, 'update_contributor');
  assert.equal(evidence.byRef.get('IV1')!.type, 'investigation');
  assert.equal(evidence.byRef.get('RI1')!.type, 'recovery_item');
  assert.ok(evidence.numbers.has('40') && evidence.numbers.has('600'));
  assert.ok(evidence.limitations.includes('The assessment shows what changed around the update, not why.'));
});

test('recovery claim checks: no ranking factors, penalties, competitors, revenue, timelines or "recovered"', () => {
  for (const sentence of ['The core update targeted thin pages.', 'Ranking factors changed in this update.', 'The site was penalized by Google.',
    'Competitors gained the clicks the site lost.', 'This will bring 20 more leads.', 'Traffic will recover within 3 weeks.',
    'The site has recovered.', 'The decline is due to the update.', 'The dip is seasonal.']) {
    assert.notEqual(recoveryAttribution(sentence), null, sentence);
  }
  for (const sentence of ['Check the Manual actions report in Search Console.', 'Asimply has no competitor data.',
    'The change may be related to the November 2026 core update.', 'Clicks fell from 1500 to 900.', 'Google released the November 2026 core update on 2026-11-10.']) {
    assert.equal(recoveryAttribution(sentence), null, sentence);
  }
});

test('recovery validation: facts, hypotheses and actions stay separate; unsupported claims are removed', () => {
  const checked = validateRecovery(recoverySchema.parse(ANSWER), updateEvidence());
  const output = checked.output;
  assert.equal(output.summary, 'Clicks fell from 1500 to 900 (40%) in the 28 days after the November 2026 core update.');
  assert.deepEqual(output.facts.map((fact) => fact.text), ['The pricing page lost clicks: 400 to 150.']);
  assert.equal(output.hypotheses.length, 1);
  assert.match(output.hypotheses[0].hypothesis, /may describe/);
  assert.deepEqual(output.actions.map((action) => action.title), ['Rewrite the pricing page title']);
  assert.ok(output.validation.withheld.some((entry) => entry.item.startsWith('The site lost rankings')), 'a cause stated as fact is withheld');
  assert.ok(checked.sources.some((source) => source.ref === 'U1') && checked.sources.some((source) => source.ref === 'A1'));
});

function harness(role: 'editor' | 'viewer' = 'editor', recovery: Record<string, { status: string; actionOverride: string | null }> = {}) {
  const memory = memoryStore({ role, evidence: rawEvidence(), updates: { [UPDATE_ID]: UPDATE_DOC }, recovery,
    pageUrls: { [PAGE]: 'https://example.com/pricing' } });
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

test('Recovery Advisor: needs an assessed update, sends it as the subject, validates and caches per update', async () => {
  const h = harness();
  assert.equal((await h.call({ action: 'generate', kind: 'recovery' })).body.error.code, 'UPDATE_REQUIRED');
  const missing = await h.call({ action: 'generate', kind: 'recovery', updateId: '99999999-9999-4999-8999-999999999999' });
  assert.deepEqual([missing.status, missing.body.error.code], [404, 'UPDATE_NOT_ASSESSED']);
  assert.equal(h.prompts.length, 0);
  const result = await h.call({ action: 'generate', kind: 'recovery', updateId: UPDATE_ID });
  assert.equal(result.status, 200);
  assert.match(h.prompts[0].prompt, /SUBJECT UPDATE\nThe evidence item with ref U1\./);
  assert.match(h.prompts[0].prompt, /never name ranking factors/);
  assert.equal(result.body.generation.output.actions.length, 1);
  const latest = await h.call({ action: 'latest', kind: 'recovery', updateId: UPDATE_ID });
  assert.equal(latest.body.generation.stale, false);
  assert.equal((await h.call({ action: 'generate', kind: 'recovery', updateId: UPDATE_ID })).body.cached, true);
  assert.equal((await harness('viewer').call({ action: 'generate', kind: 'recovery', updateId: UPDATE_ID })).status, 403);
});

test('a task from a recovery recommendation: built on the server, edited action kept, executable only for its fields, linked once', async () => {
  const key = `ctr:${PAGE_KEY16}`;
  const h = harness('editor', { [`${UPDATE_ID}:${key}`]: { status: 'open', actionOverride: 'Rewrite the title to name the plans.' } });
  const created = await h.call({ action: 'task_create', from: { type: 'recovery', updateId: UPDATE_ID, key } });
  assert.equal(created.body.created, true);
  const task = h.memory.tasks[0];
  assert.equal(task.source, 'algorithm_update');
  assert.equal(task.source_ref, `${UPDATE_ID}:${key}`);
  assert.equal(task.action, 'Rewrite the title to name the plans.', 'the team\'s edited action is used');
  assert.equal(task.action_type, undefined, 'a manual task unless a field is chosen');
  assert.match(String(task.rationale), /not why/);
  assert.equal((await h.call({ action: 'task_create', from: { type: 'recovery', updateId: UPDATE_ID, key } })).body.created, false);
  assert.equal(h.memory.recoveryLinks.length, 1);

  const exec = await h.call({ action: 'task_create', from: { type: 'recovery', updateId: UPDATE_ID, key, actionType: 'set_seo_title' } });
  assert.equal(exec.body.created, true);
  const titleTask = h.memory.tasks[1];
  assert.equal(titleTask.action_type, 'set_seo_title');
  assert.equal(titleTask.target_url, 'https://example.com/pricing');
  assert.equal((await h.call({ action: 'task_create', from: { type: 'recovery', updateId: UPDATE_ID, key: 'manual-actions', actionType: 'set_seo_title' } })).status, 404,
    'an item without that field is never executable');
  const dismissed = harness('editor', { [`${UPDATE_ID}:manual-actions`]: { status: 'dismissed', actionOverride: null } });
  assert.equal((await dismissed.call({ action: 'task_create', from: { type: 'recovery', updateId: UPDATE_ID, key: 'manual-actions' } })).status, 404,
    'a dismissed recommendation is not converted');
  assert.equal((await h.call({ action: 'task_create', from: { type: 'recovery', updateId: UPDATE_ID, key: 'unknown-key' } })).status, 404);
  assert.equal((await h.call({ action: 'task_create', from: { type: 'recovery', updateId: UPDATE_ID, key, title: 'x' } })).status, 400);
});
