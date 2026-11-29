import type { AnalysisRun, AnalysisRunsSummary } from '@/src/lib/api/analysisApi';

export const STAGE_LABELS: Record<AnalysisRun['stage'], string> = {
  queued: 'Analysis queued',
  fetching: 'Fetching website',
  analysing: 'Analysing website',
  saving: 'Saving results',
  completed: 'Analysis completed',
  failed: 'Analysis failed',
};

const ORDER: AnalysisRun['stage'][] = ['queued', 'fetching', 'analysing', 'saving', 'completed'];

export type StageItem = { stage: AnalysisRun['stage']; label: string; state: 'done' | 'current' | 'pending' };

/**
 * The stages of one run, derived only from its persisted status and stage. A succeeded
 * run shows every stage done even if no intermediate stage was ever observed by polling.
 * There is no estimated percentage.
 */
export function stageItems(run: Pick<AnalysisRun, 'status' | 'stage'>): StageItem[] {
  if (run.status === 'succeeded') {
    return ORDER.map((stage) => ({ stage, label: STAGE_LABELS[stage], state: 'done' }));
  }
  const index = ORDER.indexOf(run.stage);
  return ORDER.map((stage, position) => ({
    stage,
    label: STAGE_LABELS[stage],
    state: index === -1 || position > index ? 'pending' : position < index ? 'done' : 'current',
  }));
}

/** What the analysis panel shows. Exactly one primary state, from persisted data only. */
export type AnalysisView =
  | { kind: 'empty' }
  | { kind: 'active'; run: AnalysisRun; previousSuccess: AnalysisRun | null }
  | { kind: 'succeeded'; run: AnalysisRun }
  | { kind: 'failed'; run: AnalysisRun; previousSuccess: AnalysisRun | null };

export function analysisView(summary: AnalysisRunsSummary): AnalysisView {
  if (summary.active) {
    return { kind: 'active', run: summary.active, previousSuccess: summary.latestSucceeded };
  }
  if (summary.latestFailed) {
    return { kind: 'failed', run: summary.latestFailed, previousSuccess: summary.latestSucceeded };
  }
  if (summary.latestSucceeded) return { kind: 'succeeded', run: summary.latestSucceeded };
  return { kind: 'empty' };
}
