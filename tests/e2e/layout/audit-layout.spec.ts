import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { WebsiteAudit } from '../../../src/features/audit/WebsiteAudit';
import { FindingInspection } from '../../../src/features/audit/components/FindingDetail';
import { PageInspection } from '../../../src/features/audit/components/PageDetail';
import { OverviewTab } from '../../../src/features/audit/components/OverviewTab';
import { TargetInspection } from '../../../src/features/audit/components/TargetDetail';
import { ComparisonInspection } from '../../../src/features/audit/components/ComparisonDetail';
import { WorkspaceContext } from '../../../src/features/workspace/ProjectWorkspace';
import { queryKeys } from '../../../src/lib/api/queryKeys';
import { LATEST_RUN, latestFindings, latestPages, PROJECT_ID, runs, SITE_RUN, summaries, workspace } from '../../fixtures/audit-fixtures';
import { siteLinkTargets } from '../../fixtures/audit-link-fixtures';
import { COMPARISON_ITEMS } from '../../fixtures/audit-compare-fixtures';
import { siteOverview } from '../../fixtures/audit-site-overview';
import type { AuditPageDetail } from '../../../src/lib/api/auditSchemas';
import { renderResolved } from '../../helpers/audit-render';

// Layout harness: the real Website Audit markup with the production CSS build and synthetic
// fixtures. It checks layout only; data access and auth are covered by other suites.
// Requires `npm run build` first (reads dist/assets/*.css).

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'mobile', width: 390, height: 844 },
];
const SCREENS = ['overview', 'overview-site', 'issues', 'pages', 'history', 'page-drawer', 'page-drawer-site', 'finding-drawer', 'links', 'target-drawer', 'indexability',
  'compare', 'compare-drawer'] as const;
const SHOTS = process.env.AUDIT_LAYOUT_SHOTS;

/** A site-run page with long masked values (hreflang, redirects, canonical) and every observation state. */
function sitePage(): AuditPageDetail {
  const long = 'https://fixture.example/' + 'very-long-segment/'.repeat(8) + '***';
  return {
    ...latestPages[0], http_status: 200, depth: 3, in_sitemap: true, indexability: 'non_indexable', indexability_reasons: ['noindex_header', 'http_status_404'],
    canonical_kind: 'other', canonical_url: long, inlinks_internal: 12, redirect_chain: [{ url: long, status: 301 }], word_count_source: 'html',
    hreflang: Array.from({ length: 6 }, (_, i) => ({ hreflang: i % 2 ? 'de-AT' : '***', href: long })), hreflang_total: 6, hreflang_invalid: 1,
    structured_data_types: ['Organization', 'BreadcrumbList', 'Product'], structured_data_types_unrecognized: 1, truncated_fields: ['hreflang'],
    signal_status: { rendered_head: 'truncated', source_head: 'collected', response_headers: 'collected', redirects: 'collected', headings: 'collected', links: 'unavailable', content: 'collected', structured_data: 'collected', images: 'not_checked' },
  };
}

function css(): string {
  const dir = join(process.cwd(), 'dist', 'assets');
  return readdirSync(dir).filter((file) => file.endsWith('.css')).map((file) => readFileSync(join(dir, file), 'utf8')).join('\n');
}

async function auditMarkup(url: string, summary = summaries.failed): Promise<string> {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  client.setQueryData(queryKeys.analysisRuns(PROJECT_ID), summary);
  client.setQueryData(queryKeys.auditRun(PROJECT_ID, LATEST_RUN), runs.latest);
  client.setQueryData(queryKeys.auditRun(PROJECT_ID, SITE_RUN), runs.site);
  const html = await renderResolved(client, () => renderToStaticMarkup(
    h(QueryClientProvider, { client },
      h(WorkspaceContext.Provider, { value: workspace },
        h(MemoryRouter, { initialEntries: [url] },
          h(Routes, null,
            h(Route, { path: '/app/p/:projectId/audit', element: h(WebsiteAudit) }),
            h(Route, { path: '/app/p/:projectId/audit/:tab', element: h(WebsiteAudit) }))))),
  ));
  client.clear();
  return html;
}

/** The Overview of a partial site run (tiles, coverage bars, limitations), which the homepage fixture cannot show. */
async function siteOverviewMarkup(): Promise<string> {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const html = await renderResolved(client, () => renderToStaticMarkup(h(QueryClientProvider, { client }, h(MemoryRouter, null,
    h(OverviewTab, { projectId: PROJECT_ID, overview: siteOverview(), issuesHref: () => '#', pagesHref: () => '#', linksHref: () => '#', findingHref: () => '#' })))));
  client.clear();
  return html;
}

function drawer(content: ReactNode): string {
  // Same width and padding as the page and finding sheets (max-w-2xl / max-w-xl, px-6 py-5); the wider one is used.
  return renderToStaticMarkup(h(MemoryRouter, null,
    h('div', { className: 'ml-auto w-full max-w-2xl space-y-6 border-l border-[var(--border)] bg-[var(--bg)] px-6 py-5' }, content)));
}

/** The comparison panel of a superseded finding (both failures, the page observation), its queries answered by fixtures. */
async function compareDrawer(): Promise<string> {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  for (const run of Object.values(runs)) client.setQueryData(queryKeys.auditRun(PROJECT_ID, run.id), run);
  const item = COMPARISON_ITEMS.find((row) => row.class === 'superseded');
  if (!item) throw new Error('No superseded fixture');
  const html = await renderResolved(client, () => renderToStaticMarkup(h(QueryClientProvider, { client }, h(MemoryRouter, null,
    h('div', { className: 'ml-auto w-full max-w-2xl space-y-6 border-l border-[var(--border)] bg-[var(--bg)] px-6 py-5' },
      h(ComparisonInspection, { item, projectId: PROJECT_ID, baseId: runs.older.id, currentId: runs.latest.id }))))));
  client.clear();
  return html;
}

async function screen(name: (typeof SCREENS)[number]): Promise<string> {
  const base = `/app/p/${PROJECT_ID}/audit`;
  if (name === 'overview') return auditMarkup(base);
  if (name === 'overview-site') return siteOverviewMarkup();
  if (name === 'issues') return auditMarkup(`${base}/issues`);
  if (name === 'pages') return auditMarkup(`${base}/pages`);
  if (name === 'history') return auditMarkup(`${base}/history`);
  if (name === 'page-drawer') return drawer(h(PageInspection, { page: latestPages[0], flagged: new Set([1]), findings: null, siteFindings: null }));
  if (name === 'page-drawer-site') return drawer(h(PageInspection, { page: sitePage(), flagged: new Set<number>(), findings: null, siteFindings: null, inlinks: h('p', null, 'Linking pages') }));
  if (name === 'links') return auditMarkup(`${base}/links`, { active: null, latestSucceeded: runs.site, latestFailed: null });
  if (name === 'indexability') return auditMarkup(base + '/indexability', { active: null, latestSucceeded: runs.site, latestFailed: null });
  if (name === 'compare-drawer') return compareDrawer();
  if (name === 'compare') return auditMarkup(`${base}/compare?base=${runs.older.id}&current=${runs.latest.id}`, summaries.settled);
  if (name === 'target-drawer') {
    const long = 'https://fixture.example/' + 'very-long-segment/'.repeat(8) + '***';
    return drawer(h(TargetInspection, { target: { ...siteLinkTargets[2], url: long, final_url: long }, rulesHref: () => '#' }));
  }
  return drawer(h(FindingInspection, { finding: latestFindings[4], pageHref: '#' }));
}

const styles = css();

test.describe('Website Audit layout', () => {

  for (const viewport of VIEWPORTS) {
    for (const dark of [false, true]) {
      test(`${viewport.name} ${dark ? 'dark' : 'light'}: no page-level horizontal overflow`, async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        for (const name of SCREENS) {
          await page.setContent(
            `<!doctype html><html class="${dark ? 'dark' : ''}"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${styles}</style></head>` +
            `<body class="bg-[var(--bg)] text-[var(--text-primary)]"><main class="px-4 py-6 sm:px-6 lg:px-8"><div class="mx-auto w-full max-w-[1280px]">${await screen(name)}</div></main></body></html>`,
          );
          // As useMediaQuery does in the app: secondary sections start collapsed below 768 px.
          await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { if (window.innerWidth < 768) d.open = false; }));
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          if (SHOTS) await page.screenshot({ path: join(SHOTS, `${viewport.name}-${dark ? 'dark' : 'light'}-${name}.png`), fullPage: true });
          const widest = overflow > 1 ? await page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > document.documentElement.clientWidth + 1)
            .slice(-3).map((e) => `${e.tagName}.${e.className}`.slice(0, 120)).join(' | ')) : '';
          expect(overflow, `${name} overflows by ${overflow}px: ${widest}`).toBeLessThanOrEqual(1);
        }
      });
    }
  }
});
