import { useEffect } from 'react';
import { ErrorState } from '@/src/components/shared/States';
import type { AuditOverview } from '@/src/lib/api/auditSchemas';
import type { PageFiltersChange } from '../auditParams';
import { useCursorPages } from '../cursorPages';
import { EMPTY_PAGE_FILTERS, hasPageFilters, pageQuery, type PageListFilters } from '../pageModel';
import { useDebounced } from '../useDebounced';
import { AuditQueryError, errorMessage, usePages } from '../useAudit';
import { PageFilterBar } from './PageFilterBar';
import { PageTable } from './PageTable';
import { Pager } from './primitives';
import { InlineLoading, NoFilterResults, Notice } from './states';

export const PAGES_PAGE_SIZE = 25;

type Props = {
  projectId: string;
  runId: string;
  overview: AuditOverview;
  filters: PageListFilters;
  onFiltersChange: (change: PageFiltersChange) => void;
  pageHref: (pageId: string) => string;
};

const plural = (count: number, one: string, many: string) => `${count.toLocaleString('en')} ${count === 1 ? one : many}`;

export function PagesTab({ projectId, runId, overview, filters, onFiltersChange, pageHref }: Props) {
  const query = pageQuery({ ...filters, query: useDebounced(filters.query) });
  const pages = useCursorPages(JSON.stringify([runId, query, filters.sort]));
  const result = usePages(projectId, runId, { filters: query, sort: filters.sort, cursor: pages.cursor });
  const staleCursor = result.error instanceof AuditQueryError && result.error.code === 'INVALID_CURSOR';
  useEffect(() => {
    if (staleCursor) pages.reset();
  }, [staleCursor, pages]);

  if (overview.pages.total === 0) return <p className="text-[13px] text-[var(--text-secondary)]">No pages were stored for this analysis.</p>;
  const data = result.data;
  const first = (pages.pageNumber - 1) * PAGES_PAGE_SIZE + 1;
  return (
    <div className="space-y-4">
      <p className="text-[13px] text-[var(--text-secondary)]">
        <span className="font-medium text-[var(--text-primary)]">{plural(overview.pages.total, 'page', 'pages')}</span> stored for this analysis
        {' · '}{overview.pages.fetched.toLocaleString('en')} fetched · {overview.pages.failed.toLocaleString('en')} not fetched
      </p>
      <PageFilterBar filters={filters} overview={overview} onChange={onFiltersChange} />
      {result.isPending ? (
        <InlineLoading label="Loading analysed pages" />
      ) : result.isError || !data ? (
        <ErrorState message={errorMessage(result.error, 'Could not load analysed pages.')} onRetry={() => void result.refetch()} />
      ) : data.total === 0 ? (
        hasPageFilters(filters)
          ? <NoFilterResults what="pages" onReset={() => onFiltersChange((latest) => ({ ...EMPTY_PAGE_FILTERS, sort: latest.sort }))} />
          : <p className="text-[13px] text-[var(--text-secondary)]">No pages were stored for this analysis.</p>
      ) : (
        <>
          <p className="text-[12px] text-[var(--text-secondary)]" aria-live="polite">
            Showing {first.toLocaleString('en')}–{(first + data.items.length - 1).toLocaleString('en')} of {plural(data.total, 'matching page', 'matching pages')}
          </p>
          {data.snapshot === 'live' && <Notice>This analysis is still running, so pages and counts can change while you browse.</Notice>}
          <PageTable items={data.items} pageHref={pageHref} />
          <Pager label="Analysed pages" pageNumber={pages.pageNumber} pageSize={PAGES_PAGE_SIZE} total={data.total}
            hasMore={data.hasMore} snapshot={data.snapshot} onPrevious={pages.previous} onNext={() => data.nextCursor && pages.next(data.nextCursor)} />
        </>
      )}
    </div>
  );
}
