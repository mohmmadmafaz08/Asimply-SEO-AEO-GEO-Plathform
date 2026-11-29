import type { AnalysisRun } from '@/src/lib/api/analysisApi';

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
 * The persisted stages of a run as a list. Only the stage stored in the database is
 * shown as current: there is no estimated percentage.
 */
export function stageItems(stage: AnalysisRun['stage']): StageItem[] {
  const index = ORDER.indexOf(stage);
  return ORDER.map((item, position) => ({
    stage: item,
    label: STAGE_LABELS[item],
    state: index === -1 ? 'pending' : position < index || stage === 'completed' ? 'done' : position === index ? 'current' : 'pending',
  }));
}
