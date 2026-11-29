export const queryKeys = {
  businessContext: (projectId: string) => ['business-context', projectId] as const,
  verificationAuditLog: (projectId: string) => ['verification-audit-log', projectId] as const,
  analysisRuns: (projectId: string) => ['analysis-runs', projectId] as const,
};
