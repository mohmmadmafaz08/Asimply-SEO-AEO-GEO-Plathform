import type { ReactNode } from 'react';
import type { SeoPageFilters, SeoPageSort } from '@/src/lib/api/seoApi';
import type { PageSource, SeoPageItem } from '@/src/lib/api/seoSchemas';
import { EmptyState } from '@/src/components/shared/States';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/src/components/ui/select';
import { cn } from '@/src/lib/utils';
import { errorMessage } from '@/src/features/audit/useAudit';
import { useCursorPages } from '@/src/features/audit/cursorPages';
import { Pager } from '@/src/features/audit/components/primitives';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { formatCount, formatPosition, SOURCE_LABELS } from '../format';
import { PAGE_FLAGS } from '../seoParams';
import { useSeoPages } from '../useSeo';
import { listScope, searchDataReason, type SeoView } from '../view';
import { ChipFilter, FilterRow, SearchBox, SortSelect } from '../components/controls';
import { CoverageNote, DeltaText } from '../components/primitives';
import { clicksChange } from '../components/RowTable';

const PAGE_SIZE = 25;
const SORTS: { id: SeoPageSort; label: string }[] = [
  { id: 'clicks', label: 'Most clicks' }, { id: 'impressions', label: 'Most impressions' }, { id: 'position', label: 'Best average position' },
  { id: 'clicks_change', label: 'Largest clicks change' }, { id: 'findings', label: 'Most audit findings' }, { id: 'url', label: 'URL (A–Z)' },
];
const FLAG_LABELS = { issues: 'Has audit findings', opportunities: 'Has opportunities', declining: 'Clicks declining' } as const;
const SOURCES: PageSource[] = ['both', 'search_console', 'audit'];
const isSort = (value: string | null): value is SeoPageSort => SORTS.some((sort) => sort.id === value);
const isSource = (value: string | null): value is PageSource => SOURCES.includes(value as PageSource);

// One layout for both sizes: cards on small screens, aligned columns from 1024 px (the header row repeats the labels).
const COLUMNS = 'lg:grid lg:items-center lg:gap-4 lg:grid-cols-[minmax(0,1fr)_64px_88px_72px_96px_72px_88px]';
const COLUMNS_PLAIN = 'lg:grid lg:items-center lg:gap-4 lg:grid-cols-[minmax(0,1fr)_64px_88px_72px_72px_88px]';

function Cell({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="lg:text-right">
      <dt className="text-xs text-muted lg:sr-only">{label}</dt>
      <dd className="text-sm tabular-nums text-primary">{value}</dd>
    </div>
  );
}

function PageRow({ page, comparing, onOpen }: { page: SeoPageItem; comparing: boolean; onOpen: () => void }) {
  return (
    <li>
      <button type="button" onClick={onOpen}
        className={cn('block w-full space-y-2 px-4 py-3 text-left transition-colors hover:bg-subtle -outline-offset-2 lg:space-y-0 lg:py-2.5', comparing ? COLUMNS : COLUMNS_PLAIN)}>
        <span className="block min-w-0">
          <span className="block break-all font-mono text-xs text-primary">{page.url}</span>
          <span className="block truncate text-xs text-muted">
            {page.audit?.title ?? (page.audit ? 'No title found' : 'Not in the latest audit')} · {SOURCE_LABELS[page.source]}
          </span>
        </span>
        <dl className="grid grid-cols-3 gap-2 lg:contents">
          <Cell label="Clicks" value={formatCount(page.current?.clicks)} />
          <Cell label="Impressions" value={formatCount(page.current?.impressions)} />
          <Cell label="Avg. position" value={formatPosition(page.current?.position)} />
          {comparing && <Cell label="Clicks change" value={<DeltaText value={clicksChange(page.current, page.previous)} />} />}
          <Cell label="Audit findings" value={page.audit ? formatCount(page.audit.findings) : '—'} />
          <Cell label="Opportunities" value={page.opportunities} />
        </dl>
      </button>
    </li>
  );
}

function ColumnHeads({ comparing }: { comparing: boolean }) {
  const heads = ['Clicks', 'Impressions', 'Position', ...(comparing ? ['Clicks change'] : []), 'Findings', 'Opportunities'];
  return (
    <div aria-hidden="true" className={cn('hidden border-b border-line bg-subtle px-4 py-2 text-xs font-medium text-secondary', comparing ? COLUMNS : COLUMNS_PLAIN)}>
      <span>Page</span>
      {heads.map((head) => <span key={head} className="text-right">{head}</span>)}
    </div>
  );
}

/** Pages from Search Console and the latest Website Audit, matched conservatively (same normalized URL only). */
export function PagesTab({ view }: { view: SeoView }) {
  const { search } = view;
  const scope = listScope(view);
  const sort: SeoPageSort = isSort(search.sort) ? search.sort : 'clicks';
  const source = isSource(search.source) ? search.source : undefined;
  const filters: SeoPageFilters = { q: search.q || undefined, source, issues: search.flags.includes('issues') || undefined,
    opportunities: search.flags.includes('opportunities') || undefined, declining: search.flags.includes('declining') || undefined };
  const pages = useCursorPages(JSON.stringify([scope, filters, sort]));
  const result = useSeoPages(view.projectId, scope, { filters, sort, cursor: pages.cursor });
  const reason = searchDataReason(view);
  const comparing = scope.range.compareStart !== null;
  const filtered = Boolean(filters.q || source || search.flags.length);
  const counts = result.data?.by_source;

  return (
    <div className="space-y-4">
      <FilterRow>
        <SearchBox value={search.q} onChange={(q) => view.update({ q })} label="Search pages by URL" placeholder="Search URLs" />
        <Select value={source ?? 'all'} onValueChange={(value) => view.update({ source: value === 'all' ? null : value })}>
          <SelectTrigger className="w-auto min-w-[200px]" aria-label="Page source"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All sources</SelectItem>
            {SOURCES.map((id) => <SelectItem key={id} value={id}>{SOURCE_LABELS[id]}{counts ? ` (${counts[id]})` : ''}</SelectItem>)}
          </SelectContent>
        </Select>
        <SortSelect value={sort} options={SORTS} onChange={(value) => view.update({ sort: value === 'clicks' ? null : value })} />
      </FilterRow>
      <ChipFilter label="Show" options={PAGE_FLAGS} selected={search.flags} labels={FLAG_LABELS} onChange={(flags) => view.update({ flags })} />
      {reason && <p className="text-xs text-muted">{reason} Pages from the latest Website Audit are still listed.</p>}
      {result.isPending ? <InlineLoading label="Loading pages" />
        : result.isError || !result.data ? <InlineError message={errorMessage(result.error, 'Could not load pages.')} onRetry={() => void result.refetch()} />
        : result.data.total === 0 ? (
          <EmptyState title={filtered ? 'No pages match these filters' : 'No pages yet'}
            description={filtered ? 'Clear a filter or search for another URL.'
              : 'Pages appear once Search Console data is collected or a Website Audit has completed.'}
            actionLabel={filtered ? 'Clear filters' : undefined} onAction={() => view.update({ q: null, source: null, flags: null })} />
        ) : (
          <>
            <p className="text-xs text-muted">
              {result.data.total.toLocaleString('en')} pages · Search Console pages and audit pages are matched only when their normalized URLs are identical.
            </p>
            <div className="overflow-hidden rounded-lg border border-line">
              <ColumnHeads comparing={comparing} />
              <ul className="divide-y divide-line" aria-label="Pages">
                {result.data.items.map((page) => (
                  <PageRow key={page.page_key} page={page} comparing={comparing} onOpen={() => view.update({ page: page.page_key })} />
                ))}
              </ul>
            </div>
            <Pager label="Page list pages" pageNumber={pages.pageNumber} pageSize={PAGE_SIZE} total={result.data.total} hasMore={result.data.has_more}
              snapshot="final" onPrevious={pages.previous} onNext={() => result.data?.next_cursor && pages.next(result.data.next_cursor)} />
            {view.webScope && <CoverageNote coverage={result.data.coverage} />}
          </>
        )}
    </div>
  );
}
