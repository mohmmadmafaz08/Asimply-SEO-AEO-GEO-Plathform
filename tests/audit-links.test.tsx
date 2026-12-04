import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { WebsiteAudit } from '../src/features/audit/WebsiteAudit.tsx';
import { WorkspaceContext } from '../src/features/workspace/ProjectWorkspace.tsx';
import { queryKeys } from '../src/lib/api/queryKeys.ts';
import type { AnalysisRunsSummary } from '../src/lib/api/analysisApi.ts';
import { LinkOutcomeBadge } from '../src/features/audit/components/LinkOutcomeBadge.tsx';
import { TargetInspection } from '../src/features/audit/components/TargetDetail.tsx';
import { linkErrorText, RULES_BY_GROUP } from '../src/features/audit/linkDetail.ts';
import {
  EMPTY_LINK_FILTERS, groupOutcomeCounts, LINK_OUTCOMES, linkOutcome, outcomesOf, parseLinkSearch, writeLinkSearch,
} from '../src/features/audit/linkOutcomes.ts';
import { LATEST_RUN, PROJECT_ID, runs, SITE_RUN, summaries, workspace } from './fixtures/audit-fixtures.ts';
import { siteLinkTargets } from './fixtures/audit-link-fixtures.ts';
import { plainText, renderResolved } from './helpers/audit-render.ts';

// M4.7e Internal Links Explorer: outcome groups, URL state, honest copy and the target panel.

const SITE: AnalysisRunsSummary = { active: null, latestSucceeded: runs.site, latestFailed: null };
const base = `/app/p/${PROJECT_ID}/audit`;
const render = (node: ReactNode) => plainText(renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>));
const byId = (id: number) => siteLinkTargets.find((item) => item.id === id) ?? siteLinkTargets[0];

async function renderAudit(url: string, summary: AnalysisRunsSummary = SITE) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  client.setQueryData(queryKeys.analysisRuns(PROJECT_ID), summary);
  client.setQueryData(queryKeys.auditRun(PROJECT_ID, SITE_RUN), runs.site);
  client.setQueryData(queryKeys.auditRun(PROJECT_ID, LATEST_RUN), runs.latest);
  const html = await renderResolved(client, () => renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <WorkspaceContext.Provider value={workspace}>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path="/app/p/:projectId/audit" element={<WebsiteAudit />} />
            <Route path="/app/p/:projectId/audit/:tab" element={<WebsiteAudit />} />
          </Routes>
        </MemoryRouter>
      </WorkspaceContext.Provider>
    </QueryClientProvider>,
  ));
  client.clear();
  return { html, text: plainText(html) };
}

test('only a confirmed broken target is called broken; 401, 403, 429, 5xx and timeouts never are', () => {
  for (const outcome of LINK_OUTCOMES.filter((item) => item !== 'confirmed_broken')) {
    assert.doesNotMatch(linkOutcome(outcome).label, /broken/i, outcome);
    assert.doesNotMatch(renderToStaticMarkup(<LinkOutcomeBadge outcome={outcome} />), /critical/, `${outcome} is neutral`);
  }
  assert.match(renderToStaticMarkup(<LinkOutcomeBadge outcome="confirmed_broken" />), /critical/);
  assert.equal(linkOutcome('future_outcome').group, 'inconclusive', 'an unknown outcome is never broken or reachable');
  assert.equal(linkOutcome(null).group, 'not_checked');
  for (const id of [104, 105, 106, 107, 108]) assert.notEqual(linkOutcome(byId(id).outcome).group, 'confirmed_broken');
});

test('outcome groups map to the stored outcomes, and group counts are the exact per-outcome totals', () => {
  assert.deepEqual(outcomesOf(['not_checked']), ['out_of_scope', 'budget_skipped', 'unchecked', 'open']);
  assert.deepEqual(outcomesOf(['confirmed_broken', 'rate_limited']), ['confirmed_broken', 'rate_limited']);
  const counts = groupOutcomeCounts({ reachable: 3, budget_skipped: 2, open: 1, confirmed_broken: 1, something_new: 4 });
  assert.equal(counts.not_checked, 3);
  assert.equal(counts.inconclusive, 4);
  assert.equal(counts.confirmed_broken, 1);
});

test('links filters and the open target round-trip through the URL; malformed values are dropped', () => {
  const links = { query: 'blog', groups: ['confirmed_broken' as const, 'not_checked' as const], sort: 'outcome' as const };
  const params = new URLSearchParams('q=title');
  writeLinkSearch(params, 102, links);
  assert.deepEqual(parseLinkSearch(params), { targetId: 102, links });
  assert.equal(params.get('q'), 'title', 'the issue search is untouched');
  assert.deepEqual(parseLinkSearch(new URLSearchParams('target=0&outcome=broken,reachable&lsort=x')),
    { targetId: null, links: { ...EMPTY_LINK_FILTERS, groups: ['reachable'] } });
  assert.equal(parseLinkSearch(new URLSearchParams('target=99999999999999999')).targetId, null, 'unsafe integers are dropped');
  const empty = new URLSearchParams();
  writeLinkSearch(empty, null, EMPTY_LINK_FILTERS);
  assert.equal(empty.toString(), '');
});

test('stored error codes are explained; unknown codes are shown as stored', () => {
  assert.equal(linkErrorText('WEBSITE_TIMEOUT'), 'The request timed out.');
  assert.equal(linkErrorText('NEW_CODE'), 'Error code NEW_CODE.');
  assert.equal(linkErrorText(null), null);
  assert.deepEqual(RULES_BY_GROUP.confirmed_broken, ['links.internal.broken', 'links.internal.redirects_to_broken']);
});

test('the target panel shows the outcome, the observed status, final address and request counts', () => {
  const rulesHref = (rules: string[]) => `/issues?rule=${rules.join(',')}`;
  const broken = render(<TargetInspection target={byId(103)} rulesHref={rulesHref} />);
  assert.match(broken, /Confirmed broken The target answered 404 or 410 on two checks at least 30 seconds apart/);
  assert.match(broken, /HTTP status 410 Final address https:\/\/fixture\.example\/gone \(opens in a new tab\) Broken after a redirect Yes Requests sent 2 Observations 2/);
  assert.match(broken, /View website issues of this kind/);

  const timeout = render(<TargetInspection target={byId(108)} rulesHref={rulesHref} />);
  assert.match(timeout, /Temporarily unreachable .* this is not a broken link/);
  assert.match(timeout, /The request timed out\. \(WEBSITE_TIMEOUT\)/);
  assert.match(timeout, /HTTP status Not reported Final address Not reported/);
  assert.doesNotMatch(timeout, /Broken after a redirect/);

  const masked = render(<TargetInspection target={byId(105)} rulesHref={rulesHref} />);
  assert.match(masked, /reset\?token=\*\*\*/, 'addresses are the stored masked values');
  assert.doesNotMatch(renderToStaticMarkup(<MemoryRouter><TargetInspection target={byId(105)} rulesHref={rulesHref} /></MemoryRouter>), /href="https:\/\/fixture\.example\/account/,
    'a masked address is never a link');
  assert.doesNotMatch(render(<TargetInspection target={byId(111)} rulesHref={rulesHref} />), /View website issues/, 'no findings link without a rule');
});

test('the Links tab lists checked targets with exact outcome counts and the broken-link rule', async () => {
  const { text } = await renderAudit(`${base}/links`);
  assert.match(text, /12 internal link targets recorded · 11 with a recorded outcome · 1 not checked · 12 of 12 eligible targets planned for checking/);
  assert.match(text, /called broken only after two 404 or 410 answers at least 30 seconds apart/);
  assert.match(text, /Confirmed broken 2 Redirected 1 Access restricted 2 Rate limited 1 Temporarily unreachable 2 Blocked by robots\.txt 1 Not checked 1 Inconclusive 1 Reachable 1/);
  assert.match(text, /Showing 1–12 of 12 matching targets/);
});

test('filtering by an outcome group sends its outcomes and shows only those targets', async () => {
  const { text } = await renderAudit(`${base}/links?outcome=confirmed_broken`);
  assert.match(text, /Showing 1–2 of 2 matching targets/);
  assert.match(text, /old-offer/);
  assert.doesNotMatch(text, /\/members/);
});

test('the Overview broken-links tile opens confirmed broken targets in the Links tab', async () => {
  const { html } = await renderAudit(base);
  assert.match(html, /href="\/app\/p\/[^"]+\/audit\/links\?outcome=confirmed_broken"/);
});

test('a homepage analysis says links were not checked instead of showing an empty list', async () => {
  const { text } = await renderAudit(`${base}/links`, summaries.settled);
  assert.match(text, /Internal links are checked only in a full-site analysis/);
  assert.doesNotMatch(text, /matching targets/);
});
