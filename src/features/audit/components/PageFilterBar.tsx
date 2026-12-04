import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { Input } from '@/src/components/ui/input';
import { Button } from '@/src/components/ui/button';
import type { PageSort } from '@/src/lib/api/auditApi';
import type { AuditOverview } from '@/src/lib/api/auditSchemas';
import { cn } from '@/src/lib/utils';
import type { PageFiltersChange } from '../auditParams';
import {
  EMPTY_PAGE_FILTERS, hasPageFilters, INDEXABILITY_LABELS, INDEXABILITY_STATES, PAGE_SORTS, type PageListFilters, STATUS_CLASS_LABELS, STATUS_CLASSES,
} from '../pageModel';

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

function Chip({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={pressed} onClick={onClick}
      className={cn('inline-flex items-center gap-1.5 rounded-[6px] border px-2 py-1 text-[12px] font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]',
        pressed ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]' : 'border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]')}>
      {children}
    </button>
  );
}

const Count = ({ value }: { value: number }) => <span className="tabular-nums font-normal opacity-80">{value.toLocaleString('en')}</span>;

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={label}>
      <span className="mr-1 w-full text-[12px] text-[var(--text-secondary)] sm:w-auto">{label}</span>
      {children}
    </div>
  );
}

/** Keeps what was typed while the URL catches up (as the issue search box does). */
function SearchBox({ query, onChange }: { query: string; onChange: (change: PageFiltersChange) => void }) {
  const [text, setText] = useState(query);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (document.activeElement !== input.current) setText(query); }, [query]);
  return (
    <div className="relative w-full min-w-0 sm:w-auto sm:flex-1">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-secondary)]" aria-hidden="true" />
      <Input ref={input} type="search" value={text} maxLength={200} placeholder="Search page address or title" aria-label="Search pages" className="h-8 pl-8 text-[13px]"
        onChange={(event) => { const typed = event.target.value; setText(typed); onChange((latest) => ({ ...latest, query: typed })); }} />
    </div>
  );
}

type Props = { filters: PageListFilters; overview: AuditOverview; onChange: (change: PageFiltersChange) => void };

/**
 * Search, sort and filters for the pages list. Option counts are the run's totals (every stored page), from the
 * overview: they do not change with the other filters.
 */
export function PageFilterBar({ filters, overview, onChange }: Props) {
  const byStatus = overview.pages.by_status_class;
  const byIndex = overview.pages.by_indexability;
  const site = overview.run.scope === 'site';
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox query={filters.query} onChange={onChange} />
        <label className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
          <span className="max-sm:sr-only">Sort by</span>
          <select value={filters.sort} className="h-8 rounded-[7px] border border-[var(--border)] bg-[var(--bg)] px-2 text-[13px] text-[var(--text-primary)]"
            onChange={(event) => { const sort: PageSort = PAGE_SORTS.find((option) => option.id === event.target.value)?.id ?? 'url'; onChange((latest) => ({ ...latest, sort })); }}>
            {PAGE_SORTS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
          </select>
        </label>
        <Button size="sm" variant="ghost" disabled={!hasPageFilters(filters)} onClick={() => onChange((latest) => ({ ...EMPTY_PAGE_FILTERS, sort: latest.sort }))}>Reset filters</Button>
      </div>
      <Group label="HTTP status">
        {STATUS_CLASSES.filter((status) => (byStatus[status] ?? 0) > 0 || filters.statuses.includes(status)).map((status) => (
          <Chip key={status} pressed={filters.statuses.includes(status)} onClick={() => onChange((latest) => ({ ...latest, statuses: toggle(latest.statuses, status) }))}>
            {STATUS_CLASS_LABELS[status]} <Count value={byStatus[status] ?? 0} />
          </Chip>
        ))}
      </Group>
      {site && (
        <Group label="Indexability (technical)">
          {INDEXABILITY_STATES.filter((state) => (byIndex[state] ?? 0) > 0 || filters.indexability.includes(state)).map((state) => (
            <Chip key={state} pressed={filters.indexability.includes(state)} onClick={() => onChange((latest) => ({ ...latest, indexability: toggle(latest.indexability, state) }))}>
              {INDEXABILITY_LABELS[state]} <Count value={byIndex[state] ?? 0} />
            </Chip>
          ))}
        </Group>
      )}
      <Group label="More">
        {site && (
          <>
            <Chip pressed={filters.sitemap === 'in'} onClick={() => onChange((latest) => ({ ...latest, sitemap: latest.sitemap === 'in' ? null : 'in' }))}>
              In the sitemap <Count value={overview.pages.in_sitemap} />
            </Chip>
            <Chip pressed={filters.sitemap === 'out'} onClick={() => onChange((latest) => ({ ...latest, sitemap: latest.sitemap === 'out' ? null : 'out' }))}>Not in the sitemap</Chip>
          </>
        )}
        <Chip pressed={filters.withFindings} onClick={() => onChange((latest) => ({ ...latest, withFindings: !latest.withFindings }))}>With findings</Chip>
      </Group>
      <p className="text-[12px] text-[var(--text-secondary)]">Counts beside each option cover every page stored for this analysis.</p>
    </div>
  );
}
