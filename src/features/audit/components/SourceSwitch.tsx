import type { FiltersChange } from '../auditParams';
import type { SourceCounts } from '../issueFacets';
import type { FindingSource } from '../model';
import { RadioSegments } from './RadioSegments';

const OPTIONS: { id: FindingSource; key: keyof SourceCounts; label: string }[] = [
  { id: 'website', key: 'website', label: 'Website issues' },
  { id: 'limitations', key: 'limitations', label: 'Analysis limitations' },
  { id: null, key: 'all', label: 'All' },
];

/** Website issues, analysis limitations, or both. Counts are exact and follow the other filters; omitted while loading. */
export function SourceSwitch({ source, counts, onChange }: { source: FindingSource; counts: SourceCounts | null; onChange: (change: FiltersChange) => void }) {
  return (
    <RadioSegments label="Show findings from" value={source} onChange={(next) => onChange((latest) => ({ ...latest, source: next }))}
      options={OPTIONS.map((option) => ({ id: option.id, label: option.label, count: counts?.[option.key] }))} />
  );
}
