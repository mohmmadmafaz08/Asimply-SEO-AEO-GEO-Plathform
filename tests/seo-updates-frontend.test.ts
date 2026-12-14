import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { generationSchema, recoveryOutputSchema, taskSchema } from '../src/lib/api/aiSchemas.ts';
import { updateDetailSchema, updateListSchema } from '../src/lib/api/updatesSchemas.ts';
import { applySeoChange, parseSeoSearch, seoPath } from '../src/features/seo/seoParams.ts';
import { changeLabel, deltaDirection, kindGroup } from '../src/features/seo/updates/format.ts';
import { evidenceHref } from '../src/features/ai/links.ts';
import { sourceLink } from '../src/features/ai/plan/taskLinks.ts';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const UPDATE = '44444444-4444-4444-8444-444444444444';
// A real response of public.seo_search_update for the synthetic validation project "decline" (scripts/updates-local.ts),
// anchored on the real May 2026 core update. The traffic is synthetic; the update record is Google's.
const DETAIL = JSON.parse(readFileSync(new URL('./fixtures/search-updates/detail-synthetic-decline.json', import.meta.url), 'utf8'));

test('update URL state: the open update, its area and the timeline filters survive a reload; invalid values fall back', () => {
  const search = parseSeoSearch(new URLSearchParams(`update=${UPDATE}&area=recovery&utype=core&ustatus=completed`));
  assert.deepEqual([search.update, search.area, search.utype, search.ustatus], [UPDATE, 'recovery', 'core', 'completed']);
  const bad = parseSeoSearch(new URLSearchParams('update=not-a-uuid&area=x&utype=rumours&ustatus=maybe'));
  assert.deepEqual([bad.update, bad.area, bad.utype, bad.ustatus], [null, 'impact', 'all', 'all']);
  assert.equal(applySeoChange(new URLSearchParams(`update=${UPDATE}&area=recovery`), { area: 'impact' }).toString(), `update=${UPDATE}`,
    'defaults are not written to the URL');
  assert.equal(seoPath(PROJECT, 'updates', undefined, { update: UPDATE }), `/app/p/${PROJECT}/seo/updates?update=${UPDATE}`);
});

test('a real detail response parses, with the classification, contributors, investigation and recovery plan intact', () => {
  const parsed = updateDetailSchema.parse(DETAIL);
  const a = parsed.assessment!;
  assert.equal(a.outcome, 'decline');
  assert.equal(a.stage, 'final');
  assert.equal(a.result.daily?.filter((day) => day.phase === 'post').length, 28);
  assert.ok(a.result.contributors?.pages.some((page) => page.material && page.side === 'decline' && /^[0-9a-f]{64}$/.test(page.page_key ?? '')));
  assert.deepEqual([...new Set(a.result.investigation?.items.map((item) => item.level))].sort(), ['insufficient', 'observed', 'possible', 'supported']);
  const items = a.result.recovery?.items ?? [];
  assert.deepEqual([...new Set(items.map((item) => item.group))], ['immediate', 'short_term', 'monitoring']);
  assert.ok(items.some((item) => item.action_types.includes('set_seo_title')), 'only M6 title and meta actions are executable');
  assert.ok(items.every((item) => item.action_types.every((type) => type === 'set_seo_title' || type === 'set_meta_description')));
  assert.ok(parsed.update.source_url.startsWith('https://status.search.google.com/'));
});

test('malformed nested entries are dropped, never trusted, and an unexpected list shape does not break the timeline', () => {
  const detail = structuredClone(DETAIL);
  detail.assessment.result.recovery.items.push({ key: 'x', group: 'whenever', title: 1 });
  detail.assessment.result.investigation.items = 'nope';
  const parsed = updateDetailSchema.parse(detail);
  assert.equal(parsed.assessment!.result.recovery!.items.length, DETAIL.assessment.result.recovery.items.length);
  assert.deepEqual(parsed.assessment!.result.investigation!.items, []);
  const list = updateListSchema.parse({ status: 'ok', sync: null, data_range: null, updates: [{ id: 'bad' }] });
  assert.deepEqual(list.updates, []);
});

test('wording: changes read as numbers with direction, position lower is better, kinds group as filtered', () => {
  assert.equal(changeLabel('clicks', { previous: 3689, current: 2823, absolute: -866, relative: -0.2348 }), '−866 (−23.5%)');
  assert.equal(deltaDirection('position', { previous: 7.3, current: 8.3, absolute: 1, relative: null }), 'worse');
  assert.equal(changeLabel('clicks', undefined), '—');
  assert.deepEqual(['core_update', 'spam_update', 'serving_incident', 'discover_update'].map((kind) => kindGroup(kind as never)),
    ['core', 'spam', 'incident', 'other']);
});

test('Action Plan: recovery tasks parse and link back to the update; AI evidence links open the update', () => {
  const task = taskSchema.parse({ id: '55555555-5555-4555-8555-555555555555', source: 'algorithm_update', source_ref: `${UPDATE}:manual-actions`,
    title: 'Check manual actions', action: 'Open Search Console.', rationale: null, evidence: [], page_display: null, page_key_hex: null,
    priority: 'medium', effort: 'low', horizon: 'now', dependencies: [], expected_outcome: null, verification_method: null, notes: null,
    status: 'suggested', completion_source: null, created_at: '2026-12-14T00:00:00Z', updated_at: '2026-12-14T00:00:00Z', status_changed_at: '2026-12-14T00:00:00Z' });
  assert.equal(sourceLink(PROJECT, task)?.href, `/app/p/${PROJECT}/seo/updates?update=${UPDATE}&area=recovery`);
  assert.equal(evidenceHref(PROJECT, { kind: 'seo_update', id: UPDATE }), `/app/p/${PROJECT}/seo/updates?update=${UPDATE}`);
});

test('recovery generations parse with facts, hypotheses and actions kept apart', () => {
  const output = recoveryOutputSchema.parse({ summary: 'Clicks fell 23.5% (A1).', summary_refs: ['A1'], facts: [{ text: 'Two pages lost clicks.', evidence: ['UC1'] }],
    hypotheses: [{ hypothesis: 'The pricing page may answer its queries less completely.', how_to_check: 'Compare the page with the lost queries.', evidence: ['UC1'] }],
    actions: [{ title: 'Review the pricing page', action: 'Compare…', why: 'It lost the most clicks.', verification: 'Record the change.', priority: 'high', evidence: ['UC1'] }],
    cannot_tell: ['Competitor activity'], validation: { rejected: 0, removedSentences: 0, relabelled: 0 }, limitations: [] });
  assert.equal(output.hypotheses.length, 1);
  assert.equal(generationSchema.shape.kind.parse('recovery'), 'recovery');
});
