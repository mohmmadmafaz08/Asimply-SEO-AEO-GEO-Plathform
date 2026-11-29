import type {
  ApiResult,
  CoreWebVitalsSummary,
  CrawlJob,
  IssueCategory,
  IssueStatus,
  Keyword,
  OverviewMetrics,
  SeoIssue,
  Severity,
  TechnicalAuditSummary,
  WebsitePage,
} from '@/src/lib/types';
import { getDemoMode, loadClientState, updateClientState } from '@/src/lib/app-state';
import {
  DEMO_CRAWLS,
  DEMO_CWV,
  DEMO_ISSUES,
  DEMO_KEYWORDS,
  DEMO_OVERVIEW,
  DEMO_PAGES,
  DEMO_TECHNICAL_SUMMARY,
} from '@/src/mocks/demoData';
import { apiDelay, ok } from './client';

export interface IssueFilters {
  severity?: Severity | 'all';
  category?: IssueCategory | 'all';
  status?: IssueStatus | 'all';
  search?: string;
}

const EMPTY_OVERVIEW: OverviewMetrics = {
  overallScore: null,
  seoHealthScore: null,
  aeoReadinessScore: null,
  geoVisibilityEstimate: null,
  pagesAnalysed: null,
  organicClicks: null,
  organicImpressions: null,
  aiMentionRateEstimate: null,
  aiCitationRateEstimate: null,
  completedVerifiedTasks: 0,
  pendingApprovals: 0,
  searchConsoleConnected: false,
  geoLastSampledAt: null,
  geoSampleCount: null,
  trendSeries: [],
};

export const seoApi = {
  // TODO: GET /api/projects/:projectId/overview
  async getOverview(projectId: string): Promise<ApiResult<OverviewMetrics>> {
    await apiDelay(160);
    if (!projectId) return ok(EMPTY_OVERVIEW);
    if (getDemoMode()) {
      return ok(DEMO_OVERVIEW);
    }
    const state = loadClientState();
    const gsc = state.customIntegrations[`${projectId}:google_search_console`];
    const pendingTasks = state.customTasks.filter(
      (t) => t.projectId === projectId && t.status === 'awaiting_approval'
    ).length;
    const verifiedTasks = state.customTasks.filter(
      (t) => t.projectId === projectId && t.status === 'verified'
    ).length;
    return ok({
      ...EMPTY_OVERVIEW,
      searchConsoleConnected: gsc?.status === 'connected',
      pendingApprovals: pendingTasks,
      completedVerifiedTasks: verifiedTasks,
    });
  },

  // TODO: GET /api/projects/:projectId/crawls
  async getCrawls(projectId: string): Promise<ApiResult<CrawlJob[]>> {
    await apiDelay(140);
    if (getDemoMode()) {
      return ok(DEMO_CRAWLS.filter((c) => c.projectId === projectId || projectId === 'proj_demo_1'));
    }
    return ok([]);
  },

  // TODO: POST /api/projects/:projectId/crawls { pageLimit } -> triggers Inngest/FastAPI crawler worker
  async startCrawl(projectId: string, pageLimit: number, triggeredBy: string): Promise<ApiResult<CrawlJob>> {
    await apiDelay(250);
    const job: CrawlJob = {
      id: `crawl_${Date.now()}`,
      projectId,
      status: 'running',
      pageLimit,
      pagesDiscovered: 0,
      pagesAnalysed: 0,
      errorsCount: 0,
      startedAt: new Date().toISOString(),
      completedAt: null,
      triggeredBy,
    };
    return ok(job);
  },

  // TODO: POST /api/projects/:projectId/crawls/:crawlId/cancel
  async cancelCrawl(crawlId: string): Promise<ApiResult<{ cancelled: boolean; crawlId: string }>> {
    await apiDelay(160);
    return ok({ cancelled: true, crawlId });
  },

  // TODO: GET /api/projects/:projectId/seo/issues?severity=&category=&status=&search=
  async getIssues(projectId: string, filters?: IssueFilters): Promise<ApiResult<SeoIssue[]>> {
    await apiDelay(150);
    const state = loadClientState();
    const base = getDemoMode()
      ? DEMO_ISSUES.filter((i) => i.projectId === projectId || projectId === 'proj_demo_1')
      : [];

    const hydrated = base.map((issue) => ({
      ...issue,
      status: state.customIssuesStatus[issue.id] ?? issue.status,
    }));

    const filtered = hydrated.filter((issue) => {
      if (filters?.severity && filters.severity !== 'all' && issue.severity !== filters.severity) {
        return false;
      }
      if (filters?.category && filters.category !== 'all' && issue.category !== filters.category) {
        return false;
      }
      if (filters?.status && filters.status !== 'all' && issue.status !== filters.status) {
        return false;
      }
      if (filters?.search) {
        const q = filters.search.toLowerCase();
        return (
          issue.title.toLowerCase().includes(q) ||
          issue.affectedUrl.toLowerCase().includes(q)
        );
      }
      return true;
    });

    return ok(filtered, { total: filtered.length });
  },

  // TODO: PATCH /api/projects/:projectId/seo/issues/:issueId { status }
  async updateIssueStatus(issueId: string, status: IssueStatus): Promise<ApiResult<{ issueId: string; status: IssueStatus }>> {
    await apiDelay(140);
    updateClientState((prev) => ({
      ...prev,
      customIssuesStatus: {
        ...prev.customIssuesStatus,
        [issueId]: status,
      },
    }));
    return ok({ issueId, status });
  },

  // TODO: GET /api/projects/:projectId/seo/pages
  async getPages(projectId: string): Promise<ApiResult<WebsitePage[]>> {
    await apiDelay(150);
    if (getDemoMode()) {
      return ok(DEMO_PAGES.filter((p) => p.projectId === projectId || projectId === 'proj_demo_1'));
    }
    return ok([]);
  },

  // TODO: GET /api/projects/:projectId/seo/keywords
  async getKeywords(projectId: string): Promise<ApiResult<Keyword[]>> {
    await apiDelay(150);
    const state = loadClientState();
    const custom = state.customKeywords.filter((k) => k.projectId === projectId);
    if (getDemoMode()) {
      const demo = DEMO_KEYWORDS.filter((k) => k.projectId === projectId || projectId === 'proj_demo_1');
      return ok([...custom, ...demo], { configured: true });
    }
    const gscConnected = state.customIntegrations[`${projectId}:google_search_console`]?.status === 'connected';
    return ok(custom, { configured: gscConnected || custom.length > 0 });
  },

  // TODO: POST /api/projects/:projectId/seo/keywords { term, targetUrl }
  async addKeyword(
    projectId: string,
    payload: { term: string; targetUrl?: string }
  ): Promise<ApiResult<Keyword>> {
    await apiDelay(160);
    const kw: Keyword = {
      id: `kw_${Date.now()}`,
      projectId,
      term: payload.term.trim(),
      searchVolume: null,
      difficulty: null,
      currentPosition: null,
      change: null,
      targetUrl: payload.targetUrl?.trim() || null,
      source: 'Manual',
      updatedAt: new Date().toISOString(),
    };
    updateClientState((prev) => ({
      ...prev,
      customKeywords: [kw, ...prev.customKeywords],
    }));
    return ok(kw);
  },

  // TODO: GET /api/projects/:projectId/seo/technical
  async getTechnicalSummary(projectId: string): Promise<ApiResult<TechnicalAuditSummary | null>> {
    await apiDelay(140);
    if (getDemoMode() && projectId) {
      return ok(DEMO_TECHNICAL_SUMMARY);
    }
    return ok(null);
  },

  // TODO: GET /api/projects/:projectId/seo/cwv
  async getCoreWebVitals(projectId: string): Promise<ApiResult<CoreWebVitalsSummary>> {
    await apiDelay(140);
    if (getDemoMode() && projectId) {
      return ok(DEMO_CWV);
    }
    return ok({
      measured: false,
      lcpSeconds: null,
      inpMs: null,
      cls: null,
      measuredAt: null,
      source: null,
    });
  },
};
