import { Button } from '@/src/components/ui/button';
import { NativeSelect } from '@/src/components/ui/native-select';
import type { PageSort } from '@/src/lib/api/auditApi';
import type { AuditOverview } from '@/src/lib/api/auditSchemas';
import type { PageFiltersChange } from '../auditParams';
import {
  EMPTY_PAGE_FILTERS, hasPageFilters, INDEXABILITY_LABELS, INDEXABILITY_STATES, PAGE_SORTS, type PageListFilters, STATUS_CLASS_LABELS, STATUS_CLASSES,
} from '../pageModel';
import { Chip, Count, Group, SearchBox, toggle } from './FilterControls';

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
        <SearchBox query={filters.query} label="Search pages" placeholder="Search page address or title"
          onQuery={(typed) => onChange((latest) => ({ ...latest, query: typed }))} />
        <label className="flex items-center gap-2 text-xs text-muted">
          <span className="max-sm:sr-only">Sort by</span>
          <NativeSelect value={filters.sort}
            onChange={(event) => { const sort: PageSort = PAGE_SORTS.find((option) => option.id === event.target.value)?.id ?? 'url'; onChange((latest) => ({ ...latest, sort })); }}>
            {PAGE_SORTS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
          </NativeSelect>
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
      <p className="text-xs text-secondary">Counts beside each option cover every page stored for this analysis.</p>
    </div>
  );
}
