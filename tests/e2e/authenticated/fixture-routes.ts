import type { Page, Route } from '@playwright/test';
import type { AnalysisRun } from '../../../src/lib/api/analysisApi';
import type { AuditFinding, AuditPage } from '../../../src/lib/api/auditApi';
import { latestFindings, latestPages, olderPages, runs } from '../../fixtures/audit-fixtures';

// Answers the browser's Supabase reads for one project with synthetic fixtures, in
// PostgREST's response format. Only GET requests for this project's runs, findings and pages
// are intercepted; nothing reaches or changes the database. Test-only.

export type Scenario = 'settled' | 'active' | 'failed';

const RUNS_BY_SCENARIO: Record<Scenario, AnalysisRun[]> = {
  settled: [runs.latest, runs.older],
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

function findingRow(finding: AuditFinding, projectId: string) {
  return {
    id: finding.id, run_id: finding.runId, page_id: finding.pageId, project_id: projectId, rule_id: finding.ruleId,
    rule_version: finding.ruleVersion, category: finding.category, severity: finding.severity, title: finding.title,
    description: finding.description, recommendation: finding.recommendation, evidence: finding.evidence,
    created_at: finding.detectedAt, analysis_pages: { url: finding.pageUrl, final_url: null },
  };
}

function pageRow(page: AuditPage, projectId: string) {
  return {
    id: page.id, run_id: page.runId, project_id: projectId, url: page.url, final_url: page.finalUrl, http_status: page.httpStatus,
    title: page.title, meta_description: page.metaDescription, headings: page.headings,
    internal_link_count: page.internalLinkCount, external_link_count: page.externalLinkCount, word_count: page.wordCount,
    fetched_at: page.fetchedAt,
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
  const handle = (table: 'analysis_runs' | 'analysis_findings' | 'analysis_pages') => async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== 'GET' || eqParam(url, 'project_id') !== projectId) return route.fallback();
    const runId = eqParam(url, table === 'analysis_runs' ? 'id' : 'run_id');
    if (table === 'analysis_runs') {
      return fulfill(route, (runId ? projectRuns.filter((run) => run.id === runId) : projectRuns).map((run) => runRow(run, projectId)));
    }
    if (table === 'analysis_findings') {
      return fulfill(route, (runId === runs.latest.id ? latestFindings : []).map((finding) => findingRow(finding, projectId)));
    }
    const pages = runId === runs.latest.id ? latestPages : runId === runs.older.id ? olderPages : [];
    return fulfill(route, pages.map((auditPage) => pageRow(auditPage, projectId)));
  };
  await page.route('**/rest/v1/analysis_runs?**', handle('analysis_runs'));
  await page.route('**/rest/v1/analysis_findings?**', handle('analysis_findings'));
  await page.route('**/rest/v1/analysis_pages?**', handle('analysis_pages'));
}

export { runs };
