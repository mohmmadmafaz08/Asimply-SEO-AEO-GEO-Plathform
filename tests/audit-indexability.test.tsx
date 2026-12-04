import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { QueryClient } from '@tanstack/react-query';
import { queryKeys } from '../src/lib/api/queryKeys.ts';
import type { AuditHistoryItem } from '../src/lib/api/auditSchemas.ts';
import { INDEXABILITY_DISCLAIMER, reasonRows } from '../src/features/audit/indexabilityModel.ts';
import { runReference } from '../src/features/audit/model.ts';
import { PROJECT_ID, runs, SITE_RUN, summaries } from './fixtures/audit-fixtures.ts';
import { renderAudit } from './helpers/render-audit.tsx';

// M4.7f: Indexability view, cross-tab navigation, History refinements and the viewed-run header.

const base = `/app/p/${PROJECT_ID}/audit`;

test('indexability reasons are counted per page, labelled in plain language and sorted by pages', () => {
  assert.deepEqual(reasonRows({ noindex_header: 1, non_2xx_status: 4, other: 1, canonical_points_elsewhere: 0 }), [
    { key: 'non_2xx_status', label: 'The page answered with a status other than 2xx', pages: 4 },
    { key: 'other', label: 'Another reason (not yet described here)', pages: 1 },
    { key: 'noindex_header', label: 'The X-Robots-Tag response header says noindex', pages: 1 },
  ]);
  assert.match(INDEXABILITY_DISCLAIMER, /not proof of Google indexing/);
});

test('the Indexability tab shows states, reasons, canonical links, robots.txt and non-indexable pages of a site run', async () => {
  const { text, html } = await renderAudit(`${base}/indexability`);
  assert.match(text, /Technical indexability is not proof of Google indexing/);
  assert.match(text, /Pages by state 2 pages Indexable 1 Not indexable 1/);
  assert.match(text, /Why pages are not indexable Reason Pages The canonical link names another page 1 The X-Robots-Tag response header says noindex 1 A page with several reasons is counted under each/);
  assert.match(text, /Pages by canonical link 2 pages Points to this page 1 Points to another page 1/);
  assert.match(text, /File status Found and applied Pages not crawled because robots\.txt disallows them 0 Link targets blocked by robots\.txt \(the target or a redirect from it\) 1 \(view in Links\)/);
  assert.match(text, /Non-indexable pages \(1\) Open in Pages https:\/\/fixture\.example\/services Services The X-Robots-Tag response header says noindex · The canonical link names another page/);
  assert.match(text, /Indexability and noindex 0 Canonical links 0 Language versions \(hreflang\) 0 Structured data 0/);
  assert.match(html, /href="[^"]*\/audit\/pages\?pindex=non_indexable"/, 'the state rows open the filtered Pages list');
  assert.match(html, /href="[^"]*\/audit\/links\?outcome=robots_blocked"/);
  assert.match(html, /href="[^"]*\/audit\/issues\?source=website&amp;rule=indexability\.blocked_by_robots_but_linked"/);
  assert.match(html, /href="[^"]*\/audit\/issues\?category=international&amp;source=website"/);
  assert.doesNotMatch(text, /indexed by Google|is indexed|ranking/i, 'no claim about search engine indexing or rankings');
});

test('a homepage analysis says indexability signals were not collected', async () => {
  const { text } = await renderAudit(`${base}/indexability`, summaries.settled);
  assert.match(text, /collected only in a full-site analysis\. This homepage analysis did not collect them/);
  assert.doesNotMatch(text, /Pages by state/);
});

test('Overview coverage rows open the matching Pages and Links lists', async () => {
  const { html } = await renderAudit(base);
  assert.match(html, /href="[^"]*\/audit\/pages\?pstatus=2xx"/);
  assert.match(html, /href="[^"]*\/audit\/pages\?pindex=indexable"/);
  assert.match(html, /href="[^"]*\/audit\/links\?outcome=reachable"/);
  assert.match(html, /href="[^"]*\/audit\/links\?outcome=confirmed_broken"/);
});

test('the header names the viewed run with a link to change it', async () => {
  const { text, html } = await renderAudit(base);
  assert.match(text, new RegExp(`Viewing run ${runReference(SITE_RUN)} · Change the analysis being viewed`));
  assert.match(html, /href="\/app\/p\/[^"]+\/audit\/history"[^>]*>Change/);
});

test('History lists website issues and limitations apart, pages fetched and not fetched, and partial crawls', async () => {
  const site: AuditHistoryItem = {
    id: SITE_RUN, scope: 'site', status: 'succeeded', stage: 'completed', error_code: null, error_message: null, partial: true, pages_done: 14,
    findings_count: 7, created_at: runs.site.createdAt, started_at: runs.site.startedAt, finished_at: runs.site.finishedAt,
    summary: { pages_fetched: 12, pages_failed: 2, findings_total: 5, page_findings: 4, site_findings_stored: 1, site_findings_omitted: 0, limitations_total: 2 },
  };
  const seed = (client: QueryClient) => client.setQueryData(queryKeys.runHistory(PROJECT_ID),
    { pages: [{ items: [site], total: 1, hasMore: false, nextCursor: null, snapshot: 'final' }], pageParams: [null] });
  const { text } = await renderAudit(`${base}/history`, undefined, seed);
  assert.match(text, /12 fetched 2 not fetched Partial crawl/);
  assert.match(text, /5 website issues 2 limitations/);
});
