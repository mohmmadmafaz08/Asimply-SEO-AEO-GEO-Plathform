import { Button } from '@/src/components/ui/button';
import { NativeSelect } from '@/src/components/ui/native-select';
import { categorySchema, severitySchema } from '@/src/lib/api/auditSchemas';
import type { ComparisonSort } from '@/src/lib/api/auditComparisonApi';
import { type CompareFilters, type CompareFiltersChange, type CompareSource, EMPTY_COMPARE_FILTERS } from '../compareParams';
import { CATEGORY_LABELS, SEVERITY_LABELS } from '../model';
import { CLASS_COPY, classCounts, COMPARISON_CLASSES } from '../comparisonModel';
import { RadioSegments } from './RadioSegments';
import { Chip, Count, Group, SearchBox, toggle } from './FilterControls';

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
  return (
    <RadioSegments label="Compare findings from" value={source} onChange={(next) => onChange((latest) => ({ ...latest, source: next }))}
      options={SOURCES.map((option) => ({ ...option, count: option.id === 'all' ? undefined : counts?.[option.id] }))} />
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
        <label className="flex items-center gap-2 text-xs text-muted">
          <span className="max-sm:sr-only">Sort by</span>
          <NativeSelect value={filters.sort}
            onChange={(event) => { const sort = SORTS.find((option) => option.id === event.target.value)?.id ?? 'class'; onChange((latest) => ({ ...latest, sort })); }}>
            {SORTS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
          </NativeSelect>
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
