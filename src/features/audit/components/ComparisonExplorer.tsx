import { useEffect } from 'react';
import { ErrorState } from '@/src/components/shared/States';
import { Button } from '@/src/components/ui/button';
import { type CompareFilters, type CompareFiltersChange, EMPTY_COMPARE_FILTERS } from '../compareParams';
import { useCursorPages } from '../cursorPages';
import { AuditQueryError, errorMessage } from '../useAudit';
import { COMPARISON_PAGE_SIZE, type ComparisonInput, useComparison } from '../useComparison';
import { ComparisonFilterBar, hasCompareFilters } from './ComparisonFilterBar';
import { ComparisonTable } from './ComparisonTable';
import { Pager } from './primitives';
import { InlineLoading, NoFilterResults, Notice } from './states';

type Props = {
  projectId: string;
  baseId: string;
  currentId: string;
  /** The explorer state from the URL (what the controls show). */
  filters: CompareFilters;
  /** The server request for that state (search debounced); page 1 shares its cache entry with the overview. */
  input: Omit<ComparisonInput, 'cursor'>;
  onFiltersChange: (change: CompareFiltersChange) => void;
  itemHref: (fingerprint: string) => string;
};

const n = (value: number) => value.toLocaleString('en');
const plural = (count: number, one: string, many: string) => `${n(count)} ${count === 1 ? one : many}`;

/** Limitations excluded by the default source still exist: say how many match, with a way to show them. */
function HiddenLimitations({ count, onShow }: { count: number; onShow: () => void }) {
  if (count === 0) return null;
  return (
    <div role="note" className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-[12px]">
      <span className="text-[var(--text-secondary)]">
        {plural(count, 'analysis limitation matches', 'analysis limitations match')} these filters and {count === 1 ? 'is' : 'are'} not shown: they
        describe what the analyses could not assess, not problems of the website.
      </span>
      <Button size="sm" variant="outline" onClick={onShow}>Show analysis limitations</Button>
    </div>
  );
}

/**
 * Compared findings, one server page at a time (cursor pages of 25): exact totals for the active filters, every filter
 * applied by the server to the whole comparison, never to a loaded page.
 */
export function ComparisonExplorer({ projectId, baseId, currentId, filters, input, onFiltersChange, itemHref }: Props) {
  const pages = useCursorPages(JSON.stringify([baseId, currentId, input]));
  const result = useComparison(projectId, baseId, currentId, { ...input, cursor: pages.cursor });
  const staleCursor = result.error instanceof AuditQueryError && result.error.code === 'INVALID_CURSOR';
  useEffect(() => {
    if (staleCursor) pages.reset();
  }, [staleCursor, pages]);

  const comparison = result.data?.kind === 'ok' ? result.data.comparison : null;
  const reset = () => onFiltersChange((latest) => ({ ...EMPTY_COMPARE_FILTERS, sort: latest.sort }));
  const first = (pages.pageNumber - 1) * COMPARISON_PAGE_SIZE + 1;
  const updating = result.isPlaceholderData;

  const list = () => {
    if (result.isPending) return <InlineLoading label="Loading compared findings" />;
    if (result.isError) return <ErrorState message={errorMessage(result.error, 'Could not load the compared findings.')} onRetry={() => void result.refetch()} />;
    if (!comparison) return null;
    if (comparison.total === 0) {
      return hasCompareFilters(filters)
        ? <NoFilterResults what="compared findings" onReset={reset} />
        : <p className="text-[13px] text-[var(--text-secondary)]">Neither analysis stored a finding of this kind.</p>;
    }
    return (
      <div aria-busy={updating} className={updating ? 'space-y-3 opacity-60 transition-opacity' : 'space-y-3'}>
        <ComparisonTable items={comparison.items} itemHref={itemHref} />
        <Pager label="Compared findings" pageNumber={pages.pageNumber} pageSize={COMPARISON_PAGE_SIZE} total={comparison.total}
          hasMore={comparison.has_more && !updating} snapshot="final" onPrevious={pages.previous}
          onNext={() => comparison.next_cursor && pages.next(comparison.next_cursor)} />
      </div>
    );
  };

  return (
    <section aria-labelledby="compare-explorer" className="space-y-3">
      <h2 id="compare-explorer" className="text-[14px] font-semibold text-[var(--text-primary)]">Compared findings</h2>
      <ComparisonFilterBar filters={filters} sourceCounts={comparison?.counts.matched_by_source}
        classCounts={comparison?.counts.matched_by_class} onChange={onFiltersChange} />
      {filters.source === 'website' && comparison?.counts.matched_by_source && (
        <HiddenLimitations count={comparison.counts.matched_by_source.limitations}
          onShow={() => onFiltersChange((latest) => ({ ...latest, source: 'limitations' }))} />
      )}
      <p className="text-[12px] text-[var(--text-secondary)]" aria-live="polite">
        {updating ? 'Updating the comparison…'
          : comparison && comparison.total > 0
            ? `Showing ${n(first)}–${n(first + comparison.items.length - 1)} of ${plural(comparison.total, 'matching change', 'matching changes')}`
            : ''}
      </p>
      {filters.source !== 'website' && (
        <Notice>Analysis limitations describe what an analysis could not assess (for example a page the rendering service could not load), not problems of the website.</Notice>
      )}
      {list()}
    </section>
  );
}
