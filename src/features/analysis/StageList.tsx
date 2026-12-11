import { Check, Circle, Loader2 } from 'lucide-react';
import type { AnalysisRun } from '@/src/lib/api/analysisApi';
import { stageItems } from './stages';

/** The persisted stages of a run, in order. Derived from status and stage only; no percentages. */
export function StageList({ run }: { run: AnalysisRun }) {
  return (
    <ol className="flex flex-wrap gap-x-4 gap-y-1.5" aria-label="Analysis progress">
      {stageItems(run).map((item) => (
        <li key={item.stage} data-state={item.state} aria-current={item.state === 'current' ? 'step' : undefined}
          className="flex items-center gap-1.5 text-xs">
          {item.state === 'done' && <Check className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />}
          {item.state === 'current' && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" aria-hidden="true" />}
          {item.state === 'pending' && <Circle className="h-3.5 w-3.5 shrink-0 text-disabled" aria-hidden="true" />}
          <span className={item.state === 'current' ? 'font-medium text-primary' : 'text-muted'}>{item.label}</span>
          <span className="sr-only">({item.state === 'done' ? 'done' : item.state === 'current' ? 'in progress' : 'not started'})</span>
        </li>
      ))}
    </ol>
  );
}
