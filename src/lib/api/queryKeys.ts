export const queryKeys = {
  businessContext: (projectId: string) => ['business-context', projectId] as const,
  verificationAuditLog: (projectId: string) => ['verification-audit-log', projectId] as const,
  analysisRuns: (projectId: string) => ['analysis-runs', projectId] as const,
  // Audit keys always include the project so cached data never crosses projects.
  auditRun: (projectId: string, runId: string) => ['audit', projectId, 'run', runId] as const,
  runFindings: (projectId: string, runId: string) => ['audit', projectId, 'findings', runId] as const,
  runPages: (projectId: string, runId: string) => ['audit', projectId, 'pages', runId] as const,
  runHistory: (projectId: string) => ['audit', projectId, 'history'] as const,
};
