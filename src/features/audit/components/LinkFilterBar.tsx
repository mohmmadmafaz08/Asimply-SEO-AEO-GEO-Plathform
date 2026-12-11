import { Button } from '@/src/components/ui/button';
import { NativeSelect } from '@/src/components/ui/native-select';
import type { LinkFiltersChange } from '../auditParams';
import { EMPTY_LINK_FILTERS, LINK_GROUP_LABELS, LINK_OUTCOME_GROUPS, type LinkListFilters, type LinkOutcomeGroup } from '../linkOutcomes';
import { Chip, Count, Group, SearchBox, toggle } from './FilterControls';

type Props = { filters: LinkListFilters; groupCounts: Record<LinkOutcomeGroup, number>; onChange: (change: LinkFiltersChange) => void };

export const hasLinkFilters = (filters: LinkListFilters) => filters.query.trim() !== '' || filters.groups.length > 0;

/** Search, sort and outcome groups for the link targets. Group counts are the run's exact totals, not the filtered list. */
export function LinkFilterBar({ filters, groupCounts, onChange }: Props) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox query={filters.query} label="Search link targets" placeholder="Search target address"
          onQuery={(typed) => onChange((latest) => ({ ...latest, query: typed }))} />
        <label className="flex items-center gap-2 text-xs text-muted">
          <span className="max-sm:sr-only">Sort by</span>
          <NativeSelect value={filters.sort}
            onChange={(event) => { const sort = event.target.value === 'outcome' ? 'outcome' : 'url'; onChange((latest) => ({ ...latest, sort })); }}>
            <option value="url">Address</option>
            <option value="outcome">Outcome</option>
          </NativeSelect>
        </label>
        <Button size="sm" variant="ghost" disabled={!hasLinkFilters(filters)} onClick={() => onChange((latest) => ({ ...EMPTY_LINK_FILTERS, sort: latest.sort }))}>
          Reset filters
        </Button>
      </div>
      <Group label="Outcome">
        {LINK_OUTCOME_GROUPS.filter((group) => groupCounts[group] > 0 || filters.groups.includes(group)).map((group) => (
          <Chip key={group} pressed={filters.groups.includes(group)} onClick={() => onChange((latest) => ({ ...latest, groups: toggle(latest.groups, group) }))}>
            {LINK_GROUP_LABELS[group]} <Count value={groupCounts[group]} />
          </Chip>
        ))}
      </Group>
      <p className="text-xs text-secondary">Counts beside each outcome cover every link target of this analysis.</p>
    </div>
  );
}
