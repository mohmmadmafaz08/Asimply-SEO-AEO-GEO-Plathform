import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { WebsiteAudit } from '../../src/features/audit/WebsiteAudit.tsx';
import { WorkspaceContext } from '../../src/features/workspace/ProjectWorkspace.tsx';
import { queryKeys } from '../../src/lib/api/queryKeys.ts';
import type { AnalysisRunsSummary } from '../../src/lib/api/analysisApi.ts';
import { PROJECT_ID, runs, workspace } from '../fixtures/audit-fixtures.ts';
import { plainText, renderResolved } from './audit-render.ts';

/** The fixture site run as the latest successful analysis. */
export const SITE_SUMMARY: AnalysisRunsSummary = { active: null, latestSucceeded: runs.site, latestFailed: null };

/** Renders the real Website Audit at a URL, every audit query answered by the fixture RPC double. Test-only. */
export async function renderAudit(url: string, summary: AnalysisRunsSummary = SITE_SUMMARY, seed?: (client: QueryClient) => void) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  client.setQueryData(queryKeys.analysisRuns(PROJECT_ID), summary);
  for (const run of Object.values(runs)) client.setQueryData(queryKeys.auditRun(PROJECT_ID, run.id), run);
  seed?.(client);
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
