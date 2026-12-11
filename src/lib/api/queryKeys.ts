export const queryKeys = {
  businessContext: (projectId: string) => ['business-context', projectId] as const,
  verificationAuditLog: (projectId: string) => ['verification-audit-log', projectId] as const,
  analysisRuns: (projectId: string) => ['analysis-runs', projectId] as const,
  // Audit keys start with 'audit' (cleared together when the signed-in user or organization changes)
  // and always include the project and every input of the query, so cached data never crosses
  // projects, runs, filters, sorts or pages.
  audit: () => ['audit'] as const,
  auditRun: (projectId: string, runId: string) => ['audit', projectId, 'run', runId] as const,
  auditOverview: (projectId: string, runId: string) => ['audit', projectId, 'overview', runId] as const,
  auditFindings: (projectId: string, runId: string, input: object) => ['audit', projectId, 'findings', runId, input] as const,
  auditFacets: (projectId: string, runId: string, filters: object) => ['audit', projectId, 'facets', runId, filters] as const,
  auditFinding: (projectId: string, runId: string, findingId: string) => ['audit', projectId, 'finding', runId, findingId] as const,
  auditFindingPages: (projectId: string, runId: string, findingId: string, cursor: string | null) =>
    ['audit', projectId, 'finding-pages', runId, findingId, cursor] as const,
  auditPages: (projectId: string, runId: string, input: object) => ['audit', projectId, 'pages', runId, input] as const,
  auditPage: (projectId: string, runId: string, pageId: string) => ['audit', projectId, 'page', runId, pageId] as const,
  auditPageInlinks: (projectId: string, runId: string, pageId: string, cursor: string | null) =>
    ['audit', projectId, 'page-inlinks', runId, pageId, cursor] as const,
  auditLinkTargets: (projectId: string, runId: string, input: object) => ['audit', projectId, 'link-targets', runId, input] as const,
  auditLinkTarget: (projectId: string, runId: string, checkId: number) => ['audit', projectId, 'link-target', runId, checkId] as const,
  auditLinkReferrers: (projectId: string, runId: string, checkId: number, cursor: string | null) =>
    ['audit', projectId, 'link-referrers', runId, checkId, cursor] as const,
  runHistory: (projectId: string) => ['audit', projectId, 'history'] as const,
  // SEO Intelligence keys start with 'seo' (cleared with the audit keys on a user or organization change) and
  // include the project and every query input.
  seo: () => ['seo'] as const,
  seoProject: (projectId: string) => ['seo', projectId] as const,
  seoStatus: (projectId: string) => ['seo', projectId, 'status'] as const,
  seoConfigured: () => ['seo', 'configured'] as const,
  seoProperties: (projectId: string) => ['seo', projectId, 'properties'] as const,
  seoData: (projectId: string, kind: string, input: object) => ['seo', projectId, 'data', kind, input] as const,
  ai: (projectId: string) => ['ai', projectId] as const,
  aiStatus: (projectId: string) => ['ai', projectId, 'status'] as const,
  aiLatest: (projectId: string, kind: string, pageKey: string | null) => ['ai', projectId, 'latest', kind, pageKey] as const,
  aiConversations: (projectId: string) => ['ai', projectId, 'conversations'] as const,
  aiConversation: (projectId: string, id: string) => ['ai', projectId, 'conversation', id] as const,
  aiSuggestions: (projectId: string, pageKey: string | null) => ['ai', projectId, 'suggestions', pageKey] as const,
  aiTasks: (projectId: string) => ['ai', projectId, 'tasks'] as const,
  aiTaskEvents: (projectId: string, taskId: string) => ['ai', projectId, 'task-events', taskId] as const,
  // engine: the comparison contract the result was computed under (bumped with the comparison migration).
  auditComparison: (projectId: string, engine: string, baseRunId: string, runId: string, input: object) =>
    ['audit', projectId, 'compare', engine, baseRunId, runId, input] as const,
};
