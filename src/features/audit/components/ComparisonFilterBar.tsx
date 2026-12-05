import { useId } from 'react';
import { Button } from '@/src/components/ui/button';
import { categorySchema, severitySchema } from '@/src/lib/api/auditSchemas';
import type { ComparisonSort } from '@/src/lib/api/auditComparisonApi';
import { cn } from '@/src/lib/utils';
import { type CompareFilters, type CompareFiltersChange, type CompareSource, EMPTY_COMPARE_FILTERS } from '../compareParams';
import { CATEGORY_LABELS, SEVERITY_LABELS } from '../model';
import { CLASS_COPY, classCounts, COMPARISON_CLASSES } from '../comparisonModel';
import { Chip, Count, Group, SearchBox, SELECT, toggle } from './FilterControls';

const SOURCES: { id: CompareSource; label: string }[] = [
  { id: 'website', label: 'Website findings' },
  { id: 'limitations', label: 'Analysis limitations' },
  { id: 'all', label: 'All' },
];
const SORTS: { id: ComparisonSort; label: string }[] = [
  { id: 'class', label: 'Comparison class' },
  { id: 'severity', label: 'Severity' },
  { id: 'title', label: 'Title' },
];

export const hasCompareFilters = (filters: CompareFilters) =>
  filters.classes.length > 0 || filters.severities.length > 0 || filters.categories.length > 0 || filters.query.trim() !== '' || filters.source !== 'website';

type SourceCounts = { website: number; limitations: number } | undefined;

/**
 * Website findings or analysis limitations (website first; the limitations option and its exact count stay visible),
 * a native radio group like the Issues source switch. Counts follow every other filter.
 */
function SourceRadios({ source, counts, onChange }: { source: CompareSource; counts: SourceCounts; onChange: (change: CompareFiltersChange) => void }) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label="Compare findings from" className="inline-flex max-w-full flex-wrap gap-1 rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-1">
      {SOURCES.map((option) => {
        const count = option.id === 'all' ? undefined : counts?.[option.id];
        return (
          <label key={option.id}
            className={cn('flex cursor-pointer items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-[13px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
              'has-[:checked]:bg-[var(--bg)] has-[:checked]:text-[var(--text-primary)] has-[:checked]:shadow-sm',
              'has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--accent)]')}>
            <input type="radio" name={name} className="sr-only" checked={source === option.id} onChange={() => onChange((latest) => ({ ...latest, source: option.id }))} />
            {option.label}
            {count !== undefined && <span className="tabular-nums text-[12px] font-normal text-[var(--text-secondary)]">{count.toLocaleString('en')}</span>}
          </label>
        );
      })}
    </div>
  );
}

type Props = {
  filters: CompareFilters;
  sourceCounts: SourceCounts;
  /** Exact per-class counts under every other filter (matched_by_class); undefined while loading or from an older server. */
  classCounts: Record<string, number> | undefined;
  onChange: (change: CompareFiltersChange) => void;
};

export function ComparisonFilterBar({ filters, sourceCounts, classCounts: counts, onChange }: Props) {
  const classTotals = counts ? classCounts(counts) : null;
  return (
    <div className="space-y-3">
      <SourceRadios source={filters.source} counts={sourceCounts} onChange={onChange} />
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox query={filters.query} label="Search compared findings" placeholder="Search title, rule or page address"
          onQuery={(typed) => onChange((latest) => ({ ...latest, query: typed }))} />
        <label className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
          <span className="max-sm:sr-only">Sort by</span>
          <select value={filters.sort} className={SELECT}
            onChange={(event) => { const sort = SORTS.find((option) => option.id === event.target.value)?.id ?? 'class'; onChange((latest) => ({ ...latest, sort })); }}>
            {SORTS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
          </select>
        </label>
        <Button size="sm" variant="ghost" disabled={!hasCompareFilters(filters)}
          onClick={() => onChange((latest) => ({ ...EMPTY_COMPARE_FILTERS, sort: latest.sort }))}>Reset filters</Button>
      </div>
      <Group label="Class">
        {COMPARISON_CLASSES.map((cls) => (
          <Chip key={cls} pressed={filters.classes.includes(cls)} onClick={() => onChange((latest) => ({ ...latest, classes: toggle(latest.classes, cls) }))}>
            {CLASS_COPY[cls].label} {classTotals && <Count value={classTotals[cls]} />}
          </Chip>
        ))}
      </Group>
      <Group label="Severity">
        {severitySchema.options.map((severity) => (
          <Chip key={severity} pressed={filters.severities.includes(severity)} onClick={() => onChange((latest) => ({ ...latest, severities: toggle(latest.severities, severity) }))}>
            {SEVERITY_LABELS[severity]}
          </Chip>
        ))}
      </Group>
      <Group label="Category">
        {categorySchema.options.map((category) => (
          <Chip key={category} pressed={filters.categories.includes(category)} onClick={() => onChange((latest) => ({ ...latest, categories: toggle(latest.categories, category) }))}>
            {CATEGORY_LABELS[category]}
          </Chip>
        ))}
      </Group>
    </div>
  );
}
