import type { SeoPageFilters, SeoPageSort } from '@/src/lib/api/seoApi';
import type { PageSource, SeoPageItem } from '@/src/lib/api/seoSchemas';
import { EmptyState } from '@/src/components/shared/States';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/src/components/ui/select';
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
import { clicksChange, Stat } from '../components/RowTable';

const PAGE_SIZE = 25;
const SORTS: { id: SeoPageSort; label: string }[] = [
  { id: 'clicks', label: 'Most clicks' }, { id: 'impressions', label: 'Most impressions' }, { id: 'position', label: 'Best average position' },
  { id: 'clicks_change', label: 'Largest clicks change' }, { id: 'findings', label: 'Most audit findings' }, { id: 'url', label: 'URL (A–Z)' },
];
const FLAG_LABELS = { issues: 'Has audit findings', opportunities: 'Has opportunities', declining: 'Clicks declining' } as const;
const SOURCES: PageSource[] = ['both', 'search_console', 'audit'];
const isSort = (value: string | null): value is SeoPageSort => SORTS.some((sort) => sort.id === value);
const isSource = (value: string | null): value is PageSource => SOURCES.includes(value as PageSource);

function PageCard({ page, comparing, onOpen }: { page: SeoPageItem; comparing: boolean; onOpen: () => void }) {
  return (
    <li>
      <button type="button" onClick={onOpen}
        className="block w-full space-y-2 px-3 py-3 text-left hover:bg-[var(--surface-subtle)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--accent)]">
        <span className="block break-all font-mono text-[12px] text-[var(--text-primary)]">{page.url}</span>
        <span className="block text-[12px] text-[var(--text-secondary)]">
          {page.audit?.title ?? (page.audit ? 'No title found' : 'Not in the latest audit')} · {SOURCE_LABELS[page.source]}
        </span>
        <dl className="grid grid-cols-2 gap-2 text-[12px] sm:grid-cols-6">
          <Stat label="Clicks" value={formatCount(page.current?.clicks)} />
          <Stat label="Impressions" value={formatCount(page.current?.impressions)} />
          <Stat label="Avg. position" value={formatPosition(page.current?.position)} />
          {comparing && <Stat label="Clicks change" value={<DeltaText value={clicksChange(page.current, page.previous)} />} />}
          <Stat label="Audit findings" value={page.audit ? formatCount(page.audit.findings) : '—'} />
          <Stat label="Opportunities" value={page.opportunities} />
        </dl>
      </button>
    </li>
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
    <div className="space-y-3">
      <FilterRow>
        <SearchBox value={search.q} onChange={(q) => view.update({ q })} label="Search pages by URL" placeholder="Search URLs" />
        <Select value={source ?? 'all'} onValueChange={(value) => view.update({ source: value === 'all' ? null : value })}>
          <SelectTrigger className="h-8 w-auto min-w-[200px]" aria-label="Page source"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All sources</SelectItem>
            {SOURCES.map((id) => <SelectItem key={id} value={id}>{SOURCE_LABELS[id]}{counts ? ` (${counts[id]})` : ''}</SelectItem>)}
          </SelectContent>
        </Select>
        <SortSelect value={sort} options={SORTS} onChange={(value) => view.update({ sort: value === 'clicks' ? null : value })} />
      </FilterRow>
      <ChipFilter label="Show" options={PAGE_FLAGS} selected={search.flags} labels={FLAG_LABELS} onChange={(flags) => view.update({ flags })} />
      {reason && <p className="text-[12px] text-[var(--text-secondary)]">{reason} Pages from the latest Website Audit are still listed.</p>}
      {result.isPending ? <InlineLoading label="Loading pages" />
        : result.isError || !result.data ? <InlineError message={errorMessage(result.error, 'Could not load pages.')} onRetry={() => void result.refetch()} />
        : result.data.total === 0 ? (
          <EmptyState title={filtered ? 'No pages match these filters' : 'No pages yet'}
            description={filtered ? 'Clear a filter or search for another URL.'
              : 'Pages appear once Search Console data is collected or a Website Audit has completed.'}
            actionLabel={filtered ? 'Clear filters' : undefined} onAction={() => view.update({ q: null, source: null, flags: null })} />
        ) : (
          <>
            <p className="text-[12px] text-[var(--text-secondary)]">
              {result.data.total.toLocaleString('en')} pages · Search Console pages and audit pages are matched only when their normalized URLs are identical.
            </p>
            <ul className="divide-y divide-[var(--border)] rounded-[8px] border border-[var(--border)]" aria-label="Pages">
              {result.data.items.map((page) => (
                <PageCard key={page.page_key} page={page} comparing={comparing} onOpen={() => view.update({ page: page.page_key })} />
              ))}
            </ul>
            <Pager label="Page list pages" pageNumber={pages.pageNumber} pageSize={PAGE_SIZE} total={result.data.total} hasMore={result.data.has_more}
              snapshot="final" onPrevious={pages.previous} onNext={() => result.data?.next_cursor && pages.next(result.data.next_cursor)} />
            {view.webScope && <CoverageNote coverage={result.data.coverage} />}
          </>
        )}
    </div>
  );
}
