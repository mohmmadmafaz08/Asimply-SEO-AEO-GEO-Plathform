import type { QueryClient } from '@tanstack/react-query';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ApiResult } from '../../src/lib/types.ts';
import { getAuditOverview, getFinding, getFindingFacets, getFindingPages, getFindings, getHistory, getPage, getPages } from '../../src/lib/api/auditApi.ts';
import { getComparison, getLinkReferrers, getLinkTarget, getLinkTargets } from '../../src/lib/api/auditComparisonApi.ts';
import { COMPARISON_PAGE_SIZE, type ComparisonInput } from '../../src/features/audit/useComparison.ts';
import { fixtureRpc } from '../fixtures/audit-rpc.ts';

// Static rendering never runs queries. This helper renders, answers every audit query the render created
// through the real API client (zod parsing included) backed by the fixture RPC double, and renders again
// until nothing is pending. A component asking for the wrong inputs gets no answer and stays loading.

/** A Supabase client whose rpc() is answered by the fixture double. Test-only. */
export const fixtureClient = {
  rpc(fn: string, args: Record<string, unknown>) {
    const result = Promise.resolve({ data: fixtureRpc(fn, args), error: null });
    return Object.assign(result, { abortSignal: () => result });
  },
} as unknown as SupabaseClient;

function data<T>(result: ApiResult<T>): T {
  if (!result.ok) throw new Error(`${result.error?.code}: ${result.error?.message}`);
  return result.data as T;
}

async function answer(key: readonly unknown[]): Promise<unknown> {
  const [, projectId, kind, runId, input, extra] = key as [string, string, string, string, never, string | null];
  const options = { client: fixtureClient };
  switch (kind) {
    case 'overview': return data(await getAuditOverview(projectId, runId, options));
    case 'findings': return data(await getFindings(projectId, runId, input, options));
    case 'facets': return data(await getFindingFacets(projectId, runId, input, options));
    case 'finding': return data(await getFinding(projectId, runId, input, options));
    case 'finding-pages': return data(await getFindingPages(projectId, runId, input, { cursor: extra }, options));
    case 'pages': return data(await getPages(projectId, runId, input, options));
    case 'page': return data(await getPage(projectId, runId, input, options));
    case 'link-targets': return data(await getLinkTargets(projectId, runId, input, options));
    case 'link-target': return data(await getLinkTarget(projectId, runId, input, options));
    case 'link-referrers': return data(await getLinkReferrers(projectId, runId, input, { cursor: extra }, options));
    case 'history': return { pages: [data(await getHistory(projectId, { limit: 20 }, options))], pageParams: [null] };
    case 'compare': {
      // ['audit', projectId, 'compare', engine, baseRunId, runId, input]
      const [, , , , baseRunId, compared, request] = key as [string, string, string, string, string, string, ComparisonInput];
      return data(await getComparison(projectId, baseRunId, compared, { ...request, limit: COMPARISON_PAGE_SIZE }, options));
    }
    default: throw new Error(`No fixture answer for audit query ${JSON.stringify(key)}`);
  }
}

/** Renders until every audit query is answered (keys naming 'none' are disabled queries). */
export async function renderResolved(client: QueryClient, render: () => string, maxPasses = 6): Promise<string> {
  let html = render();
  for (let pass = 0; pass < maxPasses; pass += 1) {
    const pending = client.getQueryCache().findAll({ queryKey: ['audit'] })
      .filter((query) => query.state.data === undefined && !query.queryKey.includes('none') && query.queryKey[2] !== 'run');
    if (pending.length === 0) return html;
    for (const query of pending) client.setQueryData(query.queryKey, await answer(query.queryKey));
    html = render();
  }
  throw new Error('Audit queries did not settle');
}

export const plainText = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
