import type { Page, Route } from '@playwright/test';
import type { AnalysisRun } from '../../../src/lib/api/analysisApi';
import { runs } from '../../fixtures/audit-fixtures';
import { fixtureRpc } from '../../fixtures/audit-rpc';

// Answers the browser's Supabase reads for one project with synthetic fixtures, in PostgREST's
// response format: GET requests for this project's runs, and the audit RPCs (POST /rest/v1/rpc/audit_*)
// for this project. Nothing reaches or changes the database. Test-only.

export type Scenario = 'settled' | 'active' | 'failed' | 'site';

const RUNS_BY_SCENARIO: Record<Scenario, AnalysisRun[]> = {
  settled: [runs.latest, runs.older],
  site: [runs.site, runs.latest, runs.older],
  active: [runs.active, runs.latest, runs.older],
  failed: [runs.failed, runs.latest, runs.older],
};

function runRow(run: AnalysisRun, projectId: string) {
  return {
    id: run.id, project_id: projectId, scope: run.scope, page_limit: run.pageLimit, status: run.status, stage: run.stage,
    pages_done: run.pagesDone, findings_count: run.findingsCount, error_code: run.errorCode, error_message: run.errorMessage,
    created_at: run.createdAt, started_at: run.startedAt, finished_at: run.finishedAt,
  };
}

function eqParam(url: URL, column: string): string | null {
  const value = url.searchParams.get(column);
  return value?.startsWith('eq.') ? value.slice(3) : null;
}

/** Responds like PostgREST: an object for .maybeSingle() requests, otherwise an array with a count. */
function fulfill(route: Route, rows: unknown[]) {
  const wantsObject = (route.request().headers().accept ?? '').includes('vnd.pgrst.object');
  if (wantsObject) {
    return rows.length
      ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows[0]) })
      : route.fulfill({ status: 406, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST116', message: 'no rows' }) });
  }
  const range = rows.length ? `0-${rows.length - 1}/${rows.length}` : '*/0';
  return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'content-range': range }, body: JSON.stringify(rows) });
}

export async function serveAuditFixtures(page: Page, projectId: string, scenario: Scenario) {
  const projectRuns = RUNS_BY_SCENARIO[scenario];
  await page.route('**/rest/v1/analysis_runs?**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== 'GET' || eqParam(url, 'project_id') !== projectId) return route.fallback();
    const runId = eqParam(url, 'id');
    return fulfill(route, (runId ? projectRuns.filter((run) => run.id === runId) : projectRuns).map((run) => runRow(run, projectId)));
  });
  await page.route('**/rest/v1/rpc/audit_*', async (route) => {
    const request = route.request();
    const args = request.postDataJSON() as Record<string, unknown> | null;
    if (request.method() !== 'POST' || !args || args.p_project_id !== projectId) return route.fallback();
    const fn = new URL(request.url()).pathname.split('/').pop() ?? '';
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fixtureRpc(fn, args, projectId)) });
  });
}

export { runs };
