import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { Input } from '@/src/components/ui/input';
import { Button } from '@/src/components/ui/button';
import type { FiltersChange } from '../auditParams';
import { EVIDENCE_LABELS } from '../evidenceLevels';
import { CATEGORY_LABELS, EMPTY_FILTERS, type FindingFilters, SEVERITY_LABELS } from '../model';
import { ruleName } from '../ruleCatalog';

/** Clears search and refinements; the source switch and the sort stay as chosen. */
export const resetFilters: FiltersChange = (latest) => ({ ...EMPTY_FILTERS, source: latest.source, sort: latest.sort });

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
    <div className="relative w-full min-w-0 sm:w-auto sm:flex-1">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-secondary)]" aria-hidden="true" />
      <Input ref={input} value={text} maxLength={200} type="search"
        onChange={(event) => { const typed = event.target.value; setText(typed); onChange((latest) => ({ ...latest, query: typed })); }}
        placeholder="Search title, rule or page address" aria-label="Search findings" className="h-8 pl-8 text-[13px]" />
    </div>
  );
}

/** Search, sort and reset; `filtersButton` opens the filter sheet on screens without the rail. */
export function IssueToolbar({ filters, onChange, filtersButton }: { filters: FindingFilters; onChange: (change: FiltersChange) => void; filtersButton: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <SearchField query={filters.query} onChange={onChange} />
      <div className="flex items-center gap-2 max-sm:w-full max-sm:justify-between">
        {filtersButton}
        <label className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
          <span className="max-sm:sr-only">Sort by</span>
          <select value={filters.sort} onChange={(event) => { const sort = event.target.value === 'title' ? 'title' : 'severity'; onChange((latest) => ({ ...latest, sort })); }}
            className="h-8 rounded-[7px] border border-[var(--border)] bg-[var(--bg)] px-2 text-[13px] text-[var(--text-primary)]">
            <option value="severity">Most severe first</option>
            <option value="title">Issue title (A–Z)</option>
          </select>
        </label>
      </div>
    </div>
  );
}

type Chip = { key: string; label: string; remove: FiltersChange };

function chips(filters: FindingFilters): Chip[] {
  const without = <K extends 'severities' | 'categories' | 'rules' | 'evidence'>(key: K, value: FindingFilters[K][number]): FiltersChange =>
    (latest) => ({ ...latest, [key]: (latest[key] as string[]).filter((item) => item !== value) });
  return [
    ...(filters.query.trim() ? [{ key: 'q', label: `Search: “${filters.query.trim()}”`, remove: (latest: FindingFilters) => ({ ...latest, query: '' }) }] : []),
    ...filters.severities.map((value) => ({ key: `s:${value}`, label: SEVERITY_LABELS[value], remove: without('severities', value) })),
    ...filters.evidence.map((value) => ({ key: `e:${value}`, label: EVIDENCE_LABELS[value].label, remove: without('evidence', value) })),
    ...filters.categories.map((value) => ({ key: `c:${value}`, label: CATEGORY_LABELS[value], remove: without('categories', value) })),
    ...(filters.origin ? [{ key: 'o', label: filters.origin === 'page_rule' ? 'On one page' : 'Site-wide', remove: (latest: FindingFilters) => ({ ...latest, origin: null }) }] : []),
    ...filters.rules.map((value) => ({ key: `r:${value}`, label: ruleName(value) ?? value, remove: without('rules', value) })),
  ];
}

/** The active filters as removable chips, so filters set in the sheet or by a link stay visible. */
export function ActiveFilters({ filters, onChange }: { filters: FindingFilters; onChange: (change: FiltersChange) => void }) {
  const active = chips(filters);
  if (active.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <ul className="contents" aria-label="Active filters">
        {active.map((chip) => (
          <li key={chip.key}>
            <button type="button" onClick={() => onChange(chip.remove)}
              className="inline-flex max-w-[260px] items-center gap-1 rounded-[6px] border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2 py-0.5 text-[12px] font-medium text-[var(--accent)] hover:border-[var(--accent)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
              <span className="truncate">{chip.label}</span>
              <X className="h-3 w-3 shrink-0" aria-hidden="true" /><span className="sr-only">(remove filter)</span>
            </button>
          </li>
        ))}
      </ul>
      {active.length > 1 && (
        <Button size="sm" variant="ghost" className="h-6 px-2 text-[12px]" onClick={() => onChange(resetFilters)}>Clear all</Button>
      )}
    </div>
  );
}
