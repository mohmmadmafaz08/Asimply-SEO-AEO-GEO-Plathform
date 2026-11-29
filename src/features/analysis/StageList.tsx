import { CheckCircle2, Circle, Loader2 } from 'lucide-react';
import type { AnalysisRun } from '@/src/lib/api/analysisApi';
import { stageItems } from './stages';

/** The persisted stages of a run. Derived from status and stage only; no percentages. */
export function StageList({ run, compact = false }: { run: AnalysisRun; compact?: boolean }) {
  return (
    <ol
      className={compact ? 'flex flex-wrap gap-x-4 gap-y-1.5' : 'space-y-2'}
      aria-label="Analysis progress"
    >
      {stageItems(run).map((item) => (
        <li key={item.stage} data-state={item.state} aria-current={item.state === 'current' ? 'step' : undefined}
          className="flex items-center gap-2 text-[13px]">
          {item.state === 'done' && <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--success)]" aria-hidden="true" />}
          {item.state === 'current' && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--accent)]" aria-hidden="true" />}
          {item.state === 'pending' && <Circle className="h-4 w-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />}
          <span className={item.state === 'current' ? 'font-medium text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}>
            {item.label}
          </span>
          <span className="sr-only">({item.state === 'done' ? 'done' : item.state === 'current' ? 'in progress' : 'not started'})</span>
        </li>
      ))}
    </ol>
  );
}
