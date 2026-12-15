import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { generationSchema, recoveryOutputSchema, taskSchema } from '../src/lib/api/aiSchemas.ts';
import { updateDetailSchema, updateListSchema } from '../src/lib/api/updatesSchemas.ts';
import { applySeoChange, parseSeoSearch, seoPath } from '../src/features/seo/seoParams.ts';
import { changeLabel, deltaDirection, kindGroup, metricResultText } from '../src/features/seo/updates/format.ts';
import { dimensionRows, materialText, queryShare, rankRows, rowChange } from '../src/features/seo/updates/contributorRows.ts';
import { planCounts, remainingActionTypes, taskEntries } from '../src/features/seo/updates/recoveryTasks.ts';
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

const makeTask = (overrides: Record<string, unknown>) => taskSchema.parse({ id: '55555555-5555-4555-8555-555555555555', source: 'algorithm_update', source_ref: `${UPDATE}:k`,
  title: 'T', action: 'A', rationale: null, evidence: [], page_display: null, page_key_hex: null, priority: 'medium', effort: 'low', horizon: 'now', dependencies: [],
  expected_outcome: null, verification_method: null, notes: null, status: 'suggested', completion_source: null, created_at: '2026-12-14T00:00:00Z',
  updated_at: '2026-12-14T00:00:00Z', status_changed_at: '2026-12-15T00:00:00Z', ...overrides });

test('a recommendation with a title and a description action keeps offering the one without a task', () => {
  const key = 'a'.repeat(64);
  const item = { key: 'ctr:abc', page_key: key, action_types: ['set_seo_title', 'set_meta_description'] as ('set_seo_title' | 'set_meta_description')[] };
  const own = makeTask({ source_ref: `${UPDATE}:ctr:abc:set_seo_title`, action_type: 'set_seo_title' });
  assert.deepEqual(remainingActionTypes(item, UPDATE, []), item.action_types);
  assert.deepEqual(remainingActionTypes(item, UPDATE, [own]), ['set_meta_description']);
  const elsewhere = makeTask({ source: 'manual', source_ref: null, action_type: 'set_meta_description', page_key_hex: key, status: 'awaiting_approval' });
  assert.deepEqual(remainingActionTypes(item, UPDATE, [own, elsewhere]), [], 'an open task for the same page and field counts');
  assert.deepEqual(remainingActionTypes(item, UPDATE, [{ ...elsewhere, status: 'verified' }]), item.action_types, 'a finished one does not block a new change');
});

test('progress: the plan is counted by status, and applied, verified, rolled back and manual completions are on the timeline', () => {
  const items = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];
  const decisions = [{ key: 'b', status: 'dismissed' as const }, { key: 'c', status: 'task_created' as const }];
  assert.equal(planCounts(items, decisions, []), '1 recommendation open · 1 dismissed');
  assert.equal(planCounts(items, decisions, [{ status: 'applied' }, { status: 'verified' }, { status: 'approved' }]),
    '1 recommendation open · 1 dismissed · 3 tasks: 1 to do, 1 done but not verified, 1 verified on the live page');
  const execution = { state: 'verified', revision: 1, field: 'title', applied_at: '2026-12-16T10:00:00Z', verified_at: '2026-12-16T10:01:00Z' };
  const other = makeTask({ source: 'manual', source_ref: null, title: 'Site change', status: 'verified', completion_source: 'integration', action_type: 'set_seo_title', execution });
  assert.deepEqual(taskEntries([other], UPDATE, '2026-12-01').map((entry) => entry.text),
    ['Website change applied: Site change', 'Website change verified on the live page: Site change'], 'recorded website changes from any source, not their creation');
  const manual = makeTask({ title: 'Checked', status: 'applied', completion_source: 'manual' });
  assert.deepEqual(taskEntries([manual], UPDATE, '2026-12-01').map((entry) => entry.text), ['Task added: Checked', 'Task marked done by the team (not verified): Checked']);
  assert.deepEqual(taskEntries([other], UPDATE, '2026-12-17'), [], 'nothing from before the baseline');
});

test('where it changed: ranked by the chosen metric with material rows first, and query coverage is stated', () => {
  const result = updateDetailSchema.parse(DETAIL).assessment!.result;
  const row = (label: string, position: [number, number], material: boolean) => ({ ...result.contributors!.pages[0], label, changes: [{ metric: 'position' as const,
    absolute: position[1] - position[0], relative: null, direction: 'decline' as const, material }],
    previous: { clicks: 1, impressions: 10, ctr: 0.1, position: position[0] }, current: { clicks: 1, impressions: 10, ctr: 0.1, position: position[1] } });
  const ranked = rankRows([row('tiny', [5, 45], false), row('real', [4, 9], true), row('same', [3, 3], false)], 'position');
  assert.deepEqual(ranked.map((entry) => entry.label), ['real', 'tiny']);
  assert.equal(rowChange(ranked[0], 'position').relative, null);
  assert.equal(materialText(ranked[0]), 'Average position declined');
  assert.equal(materialText(ranked[1]), '—');
  assert.ok(dimensionRows(result, 'keywords').every((entry) => entry.label));
  assert.match(queryShare(result) ?? '', /leaves out rare queries/);
  const old = structuredClone(DETAIL);
  for (const entry of old.assessment.result.contributors.pages) delete entry.changes;
  delete old.assessment.result.query_clicks;
  assert.ok(rankRows(updateDetailSchema.parse(old).assessment!.result.contributors!.pages, 'clicks').length > 0, 'an assessment stored by impact-v1 still renders');
});

test('a day count is shown only when the days were checked', () => {
  const row = { metric: 'impressions' as const, previous: 100, current: 81, absolute: -19, relative: -0.19, direction: 'decline' as const, material: false, eligible: true, daysConsistent: null, daysRequired: 20 };
  assert.equal(metricResultText(row), 'Not material · below the change threshold');
  assert.equal(metricResultText({ ...row, daysConsistent: 12 }), 'Not material · consistent on 12 days (20 needed)');
  assert.equal(metricResultText({ ...row, material: true, daysConsistent: 28 }), 'Material · consistent on 28 days (20 needed)');
  assert.equal(metricResultText({ ...row, absolute: 0, eligible: false }), 'No change');
  assert.equal(metricResultText({ ...row, eligible: false }), 'Below the volume minimums');
});
