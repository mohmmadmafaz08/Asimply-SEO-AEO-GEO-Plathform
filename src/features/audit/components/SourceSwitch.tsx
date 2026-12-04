import { useId } from 'react';
import { cn } from '@/src/lib/utils';
import type { FiltersChange } from '../auditParams';
import type { SourceCounts } from '../issueFacets';
import type { FindingSource } from '../model';

const OPTIONS: { id: FindingSource; key: keyof SourceCounts; label: string }[] = [
  { id: 'website', key: 'website', label: 'Website issues' },
  { id: 'limitations', key: 'limitations', label: 'Analysis limitations' },
  { id: null, key: 'all', label: 'All' },
];

/**
 * Website issues, analysis limitations, or both, as a segmented control built on native radios (arrow keys move
 * between options). Counts are exact and follow the other filters; they are omitted while loading.
 */
export function SourceSwitch({ source, counts, onChange }: { source: FindingSource; counts: SourceCounts | null; onChange: (change: FiltersChange) => void }) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label="Show findings from" className="inline-flex max-w-full flex-wrap gap-1 rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-1">
      {OPTIONS.map((option) => (
        <label key={option.key}
          className={cn('flex cursor-pointer items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-[13px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
            'has-[:checked]:bg-[var(--bg)] has-[:checked]:text-[var(--text-primary)] has-[:checked]:shadow-sm',
            'has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--accent)]')}>
          <input type="radio" name={name} className="sr-only" checked={source === option.id}
            onChange={() => onChange((latest) => ({ ...latest, source: option.id }))} />
          {option.label}
          {counts && <span className="tabular-nums text-[12px] font-normal text-[var(--text-secondary)]">{counts[option.key].toLocaleString('en')}</span>}
        </label>
      ))}
    </div>
  );
}
