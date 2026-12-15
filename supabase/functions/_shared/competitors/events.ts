// The Inngest event that starts one competitor analysis. The event id is the run id, so a repeated send is deduplicated;
// the worker also refuses runs that already ended.
export const COMPETITOR_ANALYSIS_EVENT = 'competitors/analysis.requested';

export function competitorAnalysisEvent(runId: string, projectId: string) {
  return { id: `competitor-analysis-${runId}`, name: COMPETITOR_ANALYSIS_EVENT, data: { runId, projectId } };
}
