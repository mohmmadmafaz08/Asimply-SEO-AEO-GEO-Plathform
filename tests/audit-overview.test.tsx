import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { AuditOverview } from '../src/lib/api/auditSchemas.ts';
import { OverviewTab } from '../src/features/audit/components/OverviewTab.tsx';
import { PageUrl } from '../src/features/audit/components/primitives.tsx';
import { confirmedBrokenLinks, distribution, INDEXABILITY, limitationLines, linkDistribution, rulesNotEvaluated, skippedPages, STATUS_CLASSES } from '../src/features/audit/overviewModel.ts';
import { fixtureRpc } from './fixtures/audit-rpc.ts';
import { LATEST_RUN, OLDER_RUN, PROJECT_ID } from './fixtures/audit-fixtures.ts';
import { siteOverview } from './fixtures/audit-site-overview.ts';
import { plainText, renderResolved } from './helpers/audit-render.ts';

// M4.7b Overview: tiles, distributions and limitations from exact server counts; "not available" kept apart from 0.

const homepage = (runId: string) => fixtureRpc('audit_run_overview', { p_project_id: PROJECT_ID, p_run_id: runId }) as AuditOverview;

async function renderOverview(overview: AuditOverview) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const html = await renderResolved(client, () => renderToStaticMarkup(
    <QueryClientProvider client={client}><MemoryRouter>
      <OverviewTab projectId={PROJECT_ID} overview={overview} issuesHref={(f) => `/issues?${new URLSearchParams(f as Record<string, string>)}`}
        pagesHref={(p) => `/pages?${new URLSearchParams(p as Record<string, string>)}`} linksHref={(g) => `/links?outcome=${(g ?? []).join(",")}`} findingHref={(id) => `/f/${id}`} />
    </MemoryRouter></QueryClientProvider>,
  ));
  client.clear();
  return { html, text: plainText(html) };
}

test('distributions keep the server counts, a fixed order, unknown keys and no zero segments', () => {
  const result = distribution({ '4xx': 1, '2xx': 9, '7xx': 2, '5xx': 0 }, STATUS_CLASSES);
  assert.deepEqual(result.segments.map((s) => [s.key, s.count]), [['2xx', 9], ['4xx', 1], ['7xx', 2]]);
  assert.equal(result.total, 12);
  assert.equal(distribution({}, INDEXABILITY).total, 0);
});

test('homepage runs: links, skipped pages and broken links are not available, never zero', () => {
  const overview = homepage(LATEST_RUN);
  assert.equal(linkDistribution(overview).kind, 'unavailable');
  assert.equal(confirmedBrokenLinks(overview).kind, 'unavailable');
  assert.equal(skippedPages(overview).kind, 'unavailable');
  const site = siteOverview();
  assert.deepEqual(confirmedBrokenLinks(site), { kind: 'measured', value: 2 });
  assert.deepEqual(confirmedBrokenLinks({ ...site, link_targets: { ...site.link_targets, by_outcome: { reachable: 4 } } }), { kind: 'measured', value: 0 });
  assert.equal(linkDistribution({ ...site, summary: null, link_targets: { total: 0, checked: 0, unchecked: 0, by_outcome: {} } }).kind, 'unavailable',
    'a site run that never reached its summary has no link figures');
});

test('limitations list skipped and failed pages, unconcluded checks, the sitemap limit and omitted findings', () => {
  const lines = limitationLines(siteOverview()).map((line) => `${line.label}=${line.count}`);
  assert.deepEqual(lines, [
    'Pages skipped: Page limit of the analysis reached=3', 'Pages skipped: Blocked by robots.txt=1',
    'Pages not fetched: Page rendering service failed=1',
    'Link checks without a conclusion (restricted, rate limited, unreachable or not checked)=8',
    'Sitemap reading stopped at its size limit; not every listed URL was considered=null',
    'Site-wide findings detected but not stored (5 detected, at most 1,000 kept)=2',
  ]);
  assert.deepEqual(rulesNotEvaluated(siteOverview()), [{ ruleId: 'links.orphan_in_sitemap', reason: 'not every page of the website was crawled' }]);
});

test('site overview: four tiles with links to their lists, coverage bars with counts as text, limitations', async () => {
  const { html, text } = await renderOverview(siteOverview());
  assert.equal((html.match(/<dt/g) ?? []).filter(Boolean).length >= 4, true);
  assert.match(text, /Pages analysed 11 1 page not fetched · 4 skipped/);
  assert.match(text, /Website issues 6/);
  assert.match(text, /Analysis limitations 2/);
  assert.match(text, /Confirmed broken links 2 Linked from 3 pages/);
  assert.match(html, /href="\/issues\?source=limitations"/);
  assert.match(text, /2xx success 9/);
  assert.match(text, /Not indexable 2/);
  assert.match(text, /Not checked 5/);
  assert.match(text, /Access restricted 3/);
  assert.doesNotMatch(text, /Access restricted \d+ broken|Not checked \d+ broken/i);
  assert.match(text, /Sitemap page with no internal links found: not every page of the website was crawled/);
  assert.match(text, /Partial analysis/);
  assert.match(text, /Sitemap URLs 120 \(reading stopped at its limit\)/);
  assert.match(html, /class="flex h-2\.5[^"]*" aria-hidden="true"/, 'bars are decorative; the list carries the counts');
  assert.doesNotMatch(text, /score|\d+(\.\d+)?%|guarantee/i);
});

test('homepage overview says what was not collected instead of showing zeros', async () => {
  const { text } = await renderOverview(homepage(LATEST_RUN));
  assert.match(text, /Confirmed broken links Not available Homepage analyses do not crawl other pages/);
  assert.match(text, /Planned internal link targets by outcome Not available/);
  assert.match(text, /robots\.txt Not checked \(homepage analysis\)/);
  assert.match(text, /Only the homepage was analysed/);
  assert.doesNotMatch(text, /Confirmed broken links 0/);
});

test('fix first lists the most severe website findings with their evidence level', async () => {
  const { text } = await renderOverview(homepage(LATEST_RUN));
  assert.match(text, /Fix first/);
  assert.ok(text.indexOf('Page returned HTTP 503') < text.indexOf('Meta description is missing'), 'server order');
  assert.match(text, /Page returned HTTP 503 HTTP accessibility · Page returns an error status · https:\/\/fixture\.example\/ Observed/,
    'one HTTP answer is an observation, never confirmed (M4.7 corrections)');
  assert.doesNotMatch(text, /Confirmed(?! broken links)/, 'no fixture finding records two observations');
  assert.match(text, /Little text content Content · Little text content · https:\/\/fixture\.example\/ Advisory/);
  const zero = await renderOverview(homepage(OLDER_RUN));
  assert.match(zero.text, /No issues were detected by the implemented homepage checks/);
  assert.doesNotMatch(zero.text, /View all/);
});

test('fix first: every row is one link to its details (no nested links); narrow screens show three rows and a View all action', async () => {
  const { html } = await renderOverview(homepage(LATEST_RUN));
  const list = html.slice(html.indexOf('aria-label="Most severe website findings"'), html.indexOf('</ol>'));
  const rows = list.match(/<li[^>]*>/g) ?? [];
  assert.equal(rows.length, 6);
  assert.deepEqual(rows.map((row) => row.includes('max-sm:hidden')), [false, false, false, true, true, true], 'rows 4 to 8 are hidden below sm');
  assert.equal((list.match(/<a /g) ?? []).length, 6, 'one link per row; the page URL is text inside it');
  assert.match(list, /href="\/f\/f0000001-0000-4000-8000-000000000001"/);
  assert.match(html, /<a [^>]*href="\/issues\?source=website"[^>]*>View all 6 website issues<\/a>/);
  assert.match(html, /class="[^"]*sm:hidden[^"]*"><a [^>]*>View all 6/, 'all six fit on wide screens, so the action is for narrow ones only');
});

test('severity and category counts open the issue list filtered to them; empty ones are not links', async () => {
  const { html } = await renderOverview(homepage(LATEST_RUN));
  assert.match(html, /href="\/issues\?source=website&amp;severities=critical"/);
  assert.match(html, /href="\/issues\?source=website&amp;categories=metadata"/);
  assert.doesNotMatch(html, /categories=canonical/, 'a category without issues has nothing to open');
  assert.match(html, /<details open=""[^>]*><summary[^>]*><h3[^>]*>Website issues by category<\/h3>/, 'open by default where the viewport is wide (and without one)');
});

test('masked URLs are shown as text, never as links; plain http(s) URLs stay links', () => {
  const masked = renderToStaticMarkup(<PageUrl url="https://example.test/reset?token=***" />);
  assert.doesNotMatch(masked, /<a /);
  assert.match(masked, /masked/i);
  assert.match(renderToStaticMarkup(<PageUrl url="https://example.test/about" />), /<a href="https:\/\/example\.test\/about"/);
  assert.doesNotMatch(renderToStaticMarkup(<PageUrl url="javascript:alert(1)" />), /<a /);
});
