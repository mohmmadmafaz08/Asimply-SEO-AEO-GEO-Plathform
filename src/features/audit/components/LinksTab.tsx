import { useEffect } from 'react';
import { ErrorState } from '@/src/components/shared/States';
import type { AuditOverview } from '@/src/lib/api/auditSchemas';
import type { LinkFiltersChange } from '../auditParams';
import { useCursorPages } from '../cursorPages';
import { EMPTY_LINK_FILTERS, groupOutcomeCounts, type LinkListFilters, outcomesOf } from '../linkOutcomes';
import { useDebounced } from '../useDebounced';
import { AuditQueryError, errorMessage } from '../useAudit';
import { useLinkTargets } from '../useLinks';
import { hasLinkFilters, LinkFilterBar } from './LinkFilterBar';
import { LinkTable } from './LinkTable';
import { Pager } from './primitives';
import { InlineLoading, NoFilterResults, Notice } from './states';

export const LINKS_PAGE_SIZE = 25;

type Props = {
  projectId: string;
  runId: string;
  overview: AuditOverview;
  filters: LinkListFilters;
  onFiltersChange: (change: LinkFiltersChange) => void;
  targetHref: (id: number) => string;
};

const n = (value: number) => value.toLocaleString('en');
const plural = (count: number, one: string, many: string) => `${n(count)} ${count === 1 ? one : many}`;

function Summary({ overview }: { overview: AuditOverview }) {
  const targets = overview.link_targets;
  const eligible = overview.summary?.link_targets_eligible;
  const planned = overview.summary?.link_targets_planned;
  return (
    <div className="space-y-1 text-[13px] text-[var(--text-secondary)]">
      <p>
        <span className="font-medium text-[var(--text-primary)]">{plural(targets.total, 'internal link target', 'internal link targets')}</span> recorded
        {' · '}{n(targets.checked)} with a recorded outcome · {n(targets.unchecked)} not checked
        {eligible != null && planned != null && <> · {n(planned)} of {n(eligible)} eligible targets planned for checking</>}
      </p>
      <p className="text-[12px]">
        A link is called broken only after two 404 or 410 answers at least 30 seconds apart. Restricted access (401, 403), rate limits (429),
        server errors and timeouts are shown separately and are never called broken.
      </p>
    </div>
  );
}

export function LinksTab({ projectId, runId, overview, filters, onFiltersChange, targetHref }: Props) {
  const query = useDebounced(filters.query).trim();
  const input = { filters: { q: query || undefined, outcome: filters.groups.length ? outcomesOf(filters.groups) : undefined }, sort: filters.sort };
  const pages = useCursorPages(JSON.stringify([runId, input]));
  const result = useLinkTargets(projectId, overview.run.scope === 'site' ? runId : null, { ...input, cursor: pages.cursor });
  const staleCursor = result.error instanceof AuditQueryError && result.error.code === 'INVALID_CURSOR';
  useEffect(() => {
    if (staleCursor) pages.reset();
  }, [staleCursor, pages]);

  if (overview.run.scope !== 'site') {
    return <p className="text-[13px] text-[var(--text-secondary)]">Internal links are checked only in a full-site analysis. This homepage analysis did not check links.</p>;
  }
  if (overview.link_targets.total === 0) {
    return <p className="text-[13px] text-[var(--text-secondary)]">No internal link targets were recorded for this analysis.</p>;
  }
  const data = result.data;
  const first = (pages.pageNumber - 1) * LINKS_PAGE_SIZE + 1;
  return (
    <div className="space-y-4">
      <Summary overview={overview} />
      <LinkFilterBar filters={filters} groupCounts={groupOutcomeCounts(overview.link_targets.by_outcome)} onChange={onFiltersChange} />
      {result.isPending ? (
        <InlineLoading label="Loading link targets" />
      ) : result.isError || !data ? (
        <ErrorState message={errorMessage(result.error, 'Could not load the link checks.')} onRetry={() => void result.refetch()} />
      ) : data.total === 0 ? (
        hasLinkFilters(filters)
          ? <NoFilterResults what="link targets" onReset={() => onFiltersChange((latest) => ({ ...EMPTY_LINK_FILTERS, sort: latest.sort }))} />
          : <p className="text-[13px] text-[var(--text-secondary)]">No internal link targets were recorded for this analysis.</p>
      ) : (
        <>
          <p className="text-[12px] text-[var(--text-secondary)]" aria-live="polite">
            Showing {n(first)}–{n(first + data.items.length - 1)} of {plural(data.total, 'matching target', 'matching targets')}
          </p>
          {data.snapshot === 'live' && <Notice>This analysis is still running, so link checks and counts can change while you browse.</Notice>}
          <LinkTable items={data.items} targetHref={targetHref} />
          <Pager label="Link targets" pageNumber={pages.pageNumber} pageSize={LINKS_PAGE_SIZE} total={data.total}
            hasMore={data.hasMore} snapshot={data.snapshot} onPrevious={pages.previous} onNext={() => data.nextCursor && pages.next(data.nextCursor)} />
        </>
      )}
    </div>
  );
}
