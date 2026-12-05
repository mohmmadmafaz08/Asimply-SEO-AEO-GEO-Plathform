import { useId } from 'react';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { formatDateTime } from '@/src/lib/utils';
import { eligibleRuns, isOlder, type PairRun, previousOf } from '../comparePair';
import { runReference, SCOPE_LABELS } from '../model';
import { SELECT } from './FilterControls';

type Props = {
  runs: PairRun[];
  baseId: string;
  currentId: string;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  onChange: (pair: { baseId: string; currentId: string }) => void;
};

const runLabel = (run: PairRun) => `${runReference(run.id)} · ${SCOPE_LABELS[run.scope]} · ${formatDateTime(run.created_at)}`;

/** Why a run cannot be the baseline of current (the server enforces the same rules). */
function baselineProblem(run: PairRun, current: PairRun | undefined): string | null {
  if (!current) return null;
  if (run.id === current.id) return 'same analysis';
  if (run.scope !== current.scope) return 'different scope';
  if (!isOlder(run, current)) return 'not older';
  return null;
}

/**
 * The baseline (older) and current (newer) analysis, in that order. Only finished analyses are offered; a selection
 * from the URL that is not in the loaded list stays selected and is named by its reference.
 */
export function ComparePairPicker({ runs, baseId, currentId, hasMore, loadingMore, onLoadMore, onChange }: Props) {
  const ids = { base: useId(), current: useId() };
  const eligible = eligibleRuns(runs);
  const current = runs.find((run) => run.id === currentId);
  const unlisted = (id: string) => (eligible.some((run) => run.id === id) || !id ? null
    : <option value={id}>{runReference(id)} (selected)</option>);

  const chooseCurrent = (id: string) => {
    const next = runs.find((run) => run.id === id);
    const base = runs.find((run) => run.id === baseId);
    // A user choice, not a silent replacement: keep the baseline if it still fits, otherwise take the previous one.
    const keep = next && base && !baselineProblem(base, next);
    onChange({ currentId: id, baseId: keep || !next ? baseId : previousOf(next, runs)?.id ?? baseId });
  };

  return (
    <div className="flex flex-wrap items-end gap-3 rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={ids.base} className="text-[12px] font-medium text-[var(--text-secondary)]">Baseline (older)</label>
        <select id={ids.base} className={`${SELECT} max-w-full`} value={baseId} onChange={(event) => onChange({ baseId: event.target.value, currentId })}>
          {unlisted(baseId)}
          {eligible.map((run) => {
            const problem = baselineProblem(run, current);
            return <option key={run.id} value={run.id} disabled={Boolean(problem) && run.id !== baseId}>{runLabel(run)}{problem ? ` (${problem})` : ''}</option>;
          })}
        </select>
      </div>
      <ArrowRight className="mb-2 h-4 w-4 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={ids.current} className="text-[12px] font-medium text-[var(--text-secondary)]">Current (newer)</label>
        <select id={ids.current} className={`${SELECT} max-w-full`} value={currentId} onChange={(event) => chooseCurrent(event.target.value)}>
          {unlisted(currentId)}
          {eligible.map((run) => <option key={run.id} value={run.id}>{runLabel(run)}</option>)}
        </select>
      </div>
      {hasMore && (
        <Button size="sm" variant="outline" onClick={onLoadMore} disabled={loadingMore}>{loadingMore ? 'Loading…' : 'Load older analyses'}</Button>
      )}
    </div>
  );
}
