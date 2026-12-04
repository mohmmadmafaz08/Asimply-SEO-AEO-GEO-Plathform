import { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { Input } from '@/src/components/ui/input';
import { Button } from '@/src/components/ui/button';
import type { FindingCategory, FindingSeverity } from '@/src/lib/api/auditSchemas';
import { cn } from '@/src/lib/utils';
import {
  CATEGORIES, CATEGORY_LABELS, EMPTY_FILTERS, type FindingFilters, type FindingSource, hasActiveFilters, HOMEPAGE_CATEGORIES,
  SEVERITIES, SEVERITY_LABELS,
} from '../model';
import type { FiltersChange } from '../auditParams';

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

function FilterChip({ label, pressed, onClick }: { label: string; pressed: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={pressed} onClick={onClick}
      className={cn('rounded-[6px] border px-2 py-1 text-[12px] font-medium transition-colors cursor-pointer',
        pressed ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
          : 'border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]')}>
      {label}
    </button>
  );
}

export const resetFilters: FiltersChange = () => EMPTY_FILTERS;

/**
 * The search box keeps what was typed. The URL is updated in a React transition and can lag
 * behind fast typing, so a box bound directly to it would drop keystrokes. Changes made
 * elsewhere (Reset filters, back) are adopted whenever the box does not have focus.
 */
function SearchField({ query, onChange }: { query: string; onChange: (change: FiltersChange) => void }) {
  const [text, setText] = useState(query);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (document.activeElement !== input.current) setText(query);
  }, [query]);
  return (
    <div className="relative flex-1">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-secondary)]" aria-hidden="true" />
      <Input ref={input} value={text} maxLength={200}
        onChange={(event) => { const typed = event.target.value; setText(typed); onChange((latest) => ({ ...latest, query: typed })); }}
        placeholder="Search issue title, rule or affected URL" aria-label="Search findings" className="h-8 pl-8 text-[13px]" />
    </div>
  );
}

const SOURCES: { id: Exclude<FindingSource, null>; label: string }[] = [
  { id: 'website', label: 'Website issues' },
  { id: 'limitations', label: 'Analysis limitations' },
];

// Each control describes its change as a function of the latest filters, so quick
// successive changes compose instead of overwriting each other.
export function IssueFilters({ filters, scope, onChange }: { filters: FindingFilters; scope: 'homepage' | 'site'; onChange: (change: FiltersChange) => void }) {
  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <SearchField query={filters.query} onChange={onChange} />
        <label className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
          Sort by
          <select value={filters.sort} onChange={(event) => { const sort = event.target.value === 'title' ? 'title' : 'severity'; onChange((latest) => ({ ...latest, sort })); }}
            className="h-8 rounded-[7px] border border-[var(--border)] bg-[var(--bg)] px-2 text-[13px] text-[var(--text-primary)]">
            <option value="severity">Severity</option>
            <option value="title">Issue title</option>
          </select>
        </label>
        <Button size="sm" variant="ghost" onClick={() => onChange(resetFilters)} disabled={!hasActiveFilters(filters) && filters.sort === EMPTY_FILTERS.sort}>
          Reset filters
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by severity">
        <span className="mr-1 text-[12px] text-[var(--text-secondary)]">Severity</span>
        {SEVERITIES.map((severity) => (
          <FilterChip key={severity} label={SEVERITY_LABELS[severity]} pressed={filters.severities.includes(severity)}
            onClick={() => onChange((latest) => ({ ...latest, severities: toggle<FindingSeverity>(latest.severities, severity) }))} />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by category">
        <span className="mr-1 text-[12px] text-[var(--text-secondary)]">Category</span>
        {(scope === 'homepage' ? HOMEPAGE_CATEGORIES : CATEGORIES).map((category) => (
          <FilterChip key={category} label={CATEGORY_LABELS[category]} pressed={filters.categories.includes(category)}
            onClick={() => onChange((latest) => ({ ...latest, categories: toggle<FindingCategory>(latest.categories, category) }))} />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by source">
        <span className="mr-1 text-[12px] text-[var(--text-secondary)]">Source</span>
        {SOURCES.map((source) => (
          <FilterChip key={source.id} label={source.label} pressed={filters.source === source.id}
            onClick={() => onChange((latest) => ({ ...latest, source: latest.source === source.id ? null : source.id }))} />
        ))}
      </div>
    </div>
  );
}
