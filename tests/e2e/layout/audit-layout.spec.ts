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
import { WorkspaceContext } from '../../../src/features/workspace/ProjectWorkspace';
import { queryKeys } from '../../../src/lib/api/queryKeys';
import { LATEST_RUN, latestFindings, latestPages, PROJECT_ID, runs, summaries, workspace } from '../../fixtures/audit-fixtures';
import { siteOverview } from '../../fixtures/audit-site-overview';
import { renderResolved } from '../../helpers/audit-render';

// Layout harness: the real Website Audit markup with the production CSS build and synthetic
// fixtures. It checks layout only; data access and auth are covered by other suites.
// Requires `npm run build` first (reads dist/assets/*.css).

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'mobile', width: 390, height: 844 },
];
const SCREENS = ['overview', 'overview-site', 'issues', 'pages', 'history', 'page-drawer', 'finding-drawer'] as const;
const SHOTS = process.env.AUDIT_LAYOUT_SHOTS;

function css(): string {
  const dir = join(process.cwd(), 'dist', 'assets');
  return readdirSync(dir).filter((file) => file.endsWith('.css')).map((file) => readFileSync(join(dir, file), 'utf8')).join('\n');
}

async function auditMarkup(url: string, summary = summaries.failed): Promise<string> {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  client.setQueryData(queryKeys.analysisRuns(PROJECT_ID), summary);
  client.setQueryData(queryKeys.auditRun(PROJECT_ID, LATEST_RUN), runs.latest);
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
    h(OverviewTab, { projectId: PROJECT_ID, overview: siteOverview(), issuesHref: () => '#', pagesHref: '#', brokenLinksHref: '#', findingHref: () => '#' })))));
  client.clear();
  return html;
}

function drawer(content: ReactNode): string {
  // Same width and padding as the Sheet drawer (max-w-xl, px-6 py-5).
  return renderToStaticMarkup(h(MemoryRouter, null,
    h('div', { className: 'ml-auto w-full max-w-xl space-y-6 border-l border-[var(--border)] bg-[var(--bg)] px-6 py-5' }, content)));
}

async function screen(name: (typeof SCREENS)[number]): Promise<string> {
  const base = `/app/p/${PROJECT_ID}/audit`;
  if (name === 'overview') return auditMarkup(base);
  if (name === 'overview-site') return siteOverviewMarkup();
  if (name === 'issues') return auditMarkup(`${base}/issues`);
  if (name === 'pages') return auditMarkup(`${base}/pages`);
  if (name === 'history') return auditMarkup(`${base}/history`);
  if (name === 'page-drawer') return drawer(h(PageInspection, { page: latestPages[0], flagged: new Set([1]), findings: null, siteFindings: null }));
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
