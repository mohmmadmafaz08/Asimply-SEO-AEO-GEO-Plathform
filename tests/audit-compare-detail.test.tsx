import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { EXPLANATION_TITLE, explain, NEXT_ACTION } from '../src/features/audit/comparisonDetailModel.ts';
import { COMPARISON_CLASSES } from '../src/features/audit/comparisonModel.ts';
import { ComparisonInspection } from '../src/features/audit/components/ComparisonDetail.tsx';
import { COMPARISON_ENGINE } from '../src/features/audit/useComparison.ts';
import { useComparisonItem } from '../src/features/audit/useComparisonItem.ts';
import { WorkspaceContext } from '../src/features/workspace/ProjectWorkspace.tsx';
import type { ComparisonResult } from '../src/lib/api/auditComparisonApi.ts';
import { queryKeys } from '../src/lib/api/queryKeys.ts';
import { BASE_RUN, COMPARISON_ITEMS, CURRENT_RUN } from './fixtures/audit-compare-fixtures.ts';
import { PROJECT_ID, runs, workspace } from './fixtures/audit-fixtures.ts';
import { plainText, renderResolved } from './helpers/audit-render.ts';

// M4.8d: the comparison detail (the panel's content; the Sheet itself is a portal and is covered end to end).

const byDigit = (digit: string) => COMPARISON_ITEMS.find((row) => row.fingerprint === digit.repeat(64))!;

async function render(element: () => ReactElement, seed?: (client: QueryClient) => void) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  for (const run of Object.values(runs)) client.setQueryData(queryKeys.auditRun(PROJECT_ID, run.id), run);
  seed?.(client);
  const html = await renderResolved(client, () => renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <WorkspaceContext.Provider value={workspace}><MemoryRouter>{element()}</MemoryRouter></WorkspaceContext.Provider>
    </QueryClientProvider>,
  ));
  client.clear();
  return { html, text: plainText(html) };
}

const inspect = (digit: string) => render(() => (
  <ComparisonInspection item={byDigit(digit)} projectId={PROJECT_ID} baseId={BASE_RUN} currentId={CURRENT_RUN} />
));

test('explanations: the server\'s code in words, versions for rule changes, a recorded code when unknown, never "fixed"', () => {
  assert.deepEqual(explain(byDigit('5')), ['The signals this rule needs were collected for the page.']);
  assert.match(explain(byDigit('6')).join(' '), /fails differently/);
  assert.deepEqual(explain(byDigit('8')), ['Recorded reason: a_future_reason']);
  assert.match(explain(byDigit('4')).join(' '), /rule version 1 in the baseline and version 2 in the current analysis/);
  assert.match(explain(byDigit('3'))[0], /same rule version/);
  assert.deepEqual(explain({ ...byDigit('7'), reason: null }), ['The server returned no reason for this classification.']);
  for (const cls of COMPARISON_CLASSES) {
    assert.doesNotMatch(`${EXPLANATION_TITLE[cls]} ${NEXT_ACTION[cls]}`, /\bfixed\b|guarantee|will rank/i);
  }
  assert.match(NEXT_ACTION.superseded, /not resolved/);
});

test('detail: resolved shows the affirmative evidence and the current observation of the page', async () => {
  const { html, text } = await inspect('5');
  assert.match(text, /Baseline → current/);
  assert.match(text, /Evidence of resolution/);
  assert.match(text, /The signals this rule needs were collected for the page\./);
  assert.match(text, /Current observation of the page/);
  assert.match(text, /HTTP status 503/);
  assert.match(text, /Baseline finding/);
  assert.doesNotMatch(text, /Current finding/);
  assert.match(text, /Recommended next step/);
  assert.match(html, new RegExp(`href="/app/p/${PROJECT_ID}/audit/issues\\?run=${BASE_RUN}&amp;finding=b0000003-0000-4000-8000-000000000003"`));
});

test('detail: superseded shows the previous and the current failure apart', async () => {
  const { html, text } = await inspect('6');
  assert.match(text, /Why it is superseded, not resolved/);
  assert.match(text, /Previous failure \(baseline\)/);
  assert.match(text, /Current failure/);
  assert.match(html, /aria-label="Availability findings of the current analysis"/);
  assert.match(html, new RegExp(`href="/app/p/${PROJECT_ID}/audit/issues\\?run=${CURRENT_RUN}&amp;finding=f0000001-0000-4000-8000-000000000001"`));
  assert.match(html, new RegExp(`href="/app/p/${PROJECT_ID}/audit/issues\\?run=${BASE_RUN}&amp;finding=b0000004-0000-4000-8000-000000000004"`));
});

test('detail: not reassessed names the missing observation; rule changed both versions; not comparable new the baseline', async () => {
  const missing = await inspect('7');
  assert.match(missing.text, /What is missing to reassess it/);
  assert.match(missing.text, /The page did not answer successfully in that analysis\./);
  assert.match(missing.text, /What the current analysis recorded for this page/);
  const changed = await inspect('4');
  assert.match(changed.text, /Why the results are not directly comparable/);
  assert.match(changed.text, /rule version 1 in the baseline and version 2 in the current analysis/);
  assert.match(changed.text, /Baseline finding/);
  assert.match(changed.text, /Current finding/);
  const notComparable = await inspect('2');
  assert.match(notComparable.text, /Why the baseline cannot be compared/);
  assert.match(notComparable.text, /The rule did not run in that analysis\./);
  assert.match(notComparable.text, /What the baseline analysis recorded for this page/);
  const unknown = await inspect('8');
  assert.match(unknown.text, /Recorded reason: a_future_reason/);
});

function ItemProbe({ fingerprint }: { fingerprint: string }) {
  const result = useComparisonItem(PROJECT_ID, BASE_RUN, CURRENT_RUN, fingerprint);
  return <p>{result.isPending ? 'pending' : result.item ? `found: ${result.item.title}` : 'not part of the comparison'}</p>;
}

test('item lookup: an item beyond the first page is found by fingerprint; an unknown one is not; a loaded row is reused', async () => {
  const late = await render(() => <ItemProbe fingerprint={'1d'.repeat(32)} />);
  assert.match(late.text, /found: Heading missing on page 20/);
  const unknown = await render(() => <ItemProbe fingerprint={'e'.repeat(64)} />);
  assert.match(unknown.text, /not part of the comparison/);
  // A row already loaded by a list page of the same pair is used as is (no lookup by fingerprint).
  const listed = { kind: 'ok', comparison: { items: [{ ...byDigit('5'), title: 'Loaded row' }] } } as unknown as ComparisonResult;
  const cached = await render(() => <ItemProbe fingerprint={'5'.repeat(64)} />, (client) => client.setQueryData(
    queryKeys.auditComparison(PROJECT_ID, COMPARISON_ENGINE, BASE_RUN, CURRENT_RUN, { filters: {}, sort: 'class', cursor: null }), listed));
  assert.match(cached.text, /found: Loaded row/);
  // Another pair's rows are never used.
  const otherPair = await render(() => <ItemProbe fingerprint={'5'.repeat(64)} />, (client) => client.setQueryData(
    queryKeys.auditComparison(PROJECT_ID, COMPARISON_ENGINE, CURRENT_RUN, BASE_RUN, { filters: {}, sort: 'class', cursor: null }), listed));
  assert.match(otherPair.text, /found: Page title is too long/);
});
