import type { RowSort, SeoScope } from '@/src/lib/api/seoApi';
import type { Intent } from '@/src/lib/api/seoSchemas';
import { EmptyState } from '@/src/components/shared/States';
import { errorMessage } from '@/src/features/audit/useAudit';
import { useCursorPages } from '@/src/features/audit/cursorPages';
import { Pager } from '@/src/features/audit/components/primitives';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { INTENT_LABELS } from '../../format';
import { INTENTS } from '../../seoParams';
import { useSeoRows } from '../../useSeo';
import type { SeoView } from '../../view';
import { ChipFilter, FilterRow, SearchBox, SortSelect } from '../../components/controls';
import { CoverageNote, IntentBadge, MeasuredLabel, ToggleChip } from '../../components/primitives';
import { RowTable } from '../../components/RowTable';
import { SaveKeywordButton } from '../../components/SaveKeywordButton';

const PAGE_SIZE = 50;
const SORTS: { id: RowSort; label: string }[] = [
  { id: 'clicks', label: 'Most clicks' }, { id: 'impressions', label: 'Most impressions' }, { id: 'ctr', label: 'Highest CTR' },
  { id: 'position', label: 'Best average position' }, { id: 'clicks_change', label: 'Largest clicks change' },
  { id: 'impressions_change', label: 'Largest impressions change' }, { id: 'key', label: 'Query (A–Z)' },
];
const isSort = (value: string | null): value is RowSort => SORTS.some((sort) => sort.id === value);

/** Queries measured by Search Console (web search), with rule-inferred intent shown with its signals. */
export function QueryList({ view, scope }: { view: SeoView; scope: SeoScope }) {
  const { search } = view;
  const sort: RowSort = isSort(search.sort) ? search.sort : 'clicks';
  const filters = { q: search.q || undefined, intent: search.intent.length ? search.intent : undefined, saved: search.saved ?? undefined };
  const pages = useCursorPages(JSON.stringify([scope, filters, sort]));
  const rows = useSeoRows(view.projectId, scope, { dimension: 'query', filters, sort, cursor: pages.cursor, limit: PAGE_SIZE });
  const comparing = scope.range.compareStart !== null;
  const filtered = Boolean(filters.q || filters.intent || filters.saved !== undefined);

  return (
    <div className="space-y-4">
      <FilterRow>
        <SearchBox value={search.q} onChange={(q) => view.update({ q })} label="Search queries" placeholder="Search queries" />
        <SortSelect value={sort} options={SORTS} onChange={(value) => view.update({ sort: value === 'clicks' ? null : value })} />
        <ToggleChip pressed={search.saved === true} onClick={() => view.update({ saved: search.saved === true ? null : true })}>Saved only</ToggleChip>
        <MeasuredLabel />
      </FilterRow>
      <ChipFilter label="Intent (inferred)" options={INTENTS} selected={search.intent} labels={INTENT_LABELS as Record<Intent, string>}
        onChange={(intent) => view.update({ intent })} />
      {rows.isPending ? <InlineLoading label="Loading queries" />
        : rows.isError || !rows.data ? <InlineError message={errorMessage(rows.error, 'Could not load queries.')} onRetry={() => void rows.refetch()} />
        : rows.data.total === 0 ? (
          <EmptyState title={filtered ? 'No queries match these filters' : 'No queries in this range'}
            description={filtered ? 'Clear a filter or search for another term.' : 'Search Console reported no queries with impressions for the selected range. Keyword ideas from your business context do not need search traffic.'}
            actionLabel={filtered ? 'Clear filters' : 'See keyword ideas'}
            onAction={() => view.update(filtered ? { q: null, intent: null, saved: null } : { view: 'ideas', sort: null })} />
        ) : (
          <>
            <p className="text-xs text-muted">{rows.data.total.toLocaleString('en')} queries · intent is inferred from the wording by rules, not reported by Google.</p>
            <RowTable items={rows.data.items} keyLabel="Query" caption="Search Console queries" comparing={comparing}
              renderKey={(item) => <span className="inline-flex flex-wrap items-baseline gap-x-3">{item.key}<IntentBadge intent={item.intent} signals={item.intent_signals} /></span>}
              onOpen={(item) => view.update({ query: item.key_hash })}
              action={(item) => <SaveKeywordButton view={view} keyword={item.key} source="search_console" savedId={item.saved?.id ?? null} />} />
            <Pager label="Query pages" pageNumber={pages.pageNumber} pageSize={PAGE_SIZE} total={rows.data.total} hasMore={rows.data.has_more} snapshot="final"
              onPrevious={pages.previous} onNext={() => rows.data?.next_cursor && pages.next(rows.data.next_cursor)} />
            <CoverageNote coverage={rows.data.coverage} />
          </>
        )}
    </div>
  );
}
