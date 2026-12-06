import type { Page, Route } from '@playwright/test';
import { type SeoScenario, searchConsoleFunction, seoRpc } from '../../fixtures/seo-fixtures';

// Answers this project's SEO reads (POST /rest/v1/rpc/seo_*) and the search-console function's read-only actions with
// synthetic fixtures. Nothing reaches Google or the database. With hold, seo_status never answers (loading state).
// Any other search-console action (start, select, sync, disconnect, refresh) is refused and recorded. stop() removes
// only these handlers, so the read-only guard of support.ts stays in place. Test-only.

const RPC = '**/rest/v1/rpc/seo_*';
const FUNCTION = '**/functions/v1/search-console';

export async function serveSeoFixtures(page: Page, projectId: string, scenario: SeoScenario, options: { hold?: boolean } = {}) {
  const refused: string[] = [];
  const rpc = async (route: Route) => {
    const request = route.request();
    const args = request.postDataJSON() as Record<string, unknown> | null;
    if (request.method() !== 'POST' || !args || args.p_project_id !== projectId) return route.fallback();
    const fn = new URL(request.url()).pathname.split('/').pop() ?? '';
    if (options.hold && fn === 'seo_status') return undefined; // never fulfilled: the page stays in its loading state
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(seoRpc(fn, args, scenario)) });
  };
  const edge = async (route: Route) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const body = (route.request().postDataJSON() ?? {}) as { action?: string };
    const answer = searchConsoleFunction(body, scenario);
    if (answer === null) {
      refused.push(String(body.action));
      return route.abort();
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(answer) });
  };
  await page.route(RPC, rpc);
  await page.route(FUNCTION, edge);
  return {
    refused,
    stop: async () => {
      await page.unroute(RPC, rpc);
      await page.unroute(FUNCTION, edge);
    },
  };
}
