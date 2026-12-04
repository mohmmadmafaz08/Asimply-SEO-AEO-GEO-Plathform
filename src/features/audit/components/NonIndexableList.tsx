import { Link } from 'react-router-dom';
import { useCursorPages } from '../cursorPages';
import { indexabilityReason } from '../pageModel';
import { errorMessage, usePages } from '../useAudit';
import { Pager } from './primitives';
import { InlineError, InlineLoading } from './states';

const SIZE = 25;
const FILTERS = { indexability: ['non_indexable' as const] };

type Props = { projectId: string; runId: string; pageHref: (pageId: string) => string };

/** The run's non-indexable pages with their stored reasons, one server page at a time (audit_pages). */
export function NonIndexableList({ projectId, runId, pageHref }: Props) {
  const pages = useCursorPages(`${runId}:non-indexable`);
  const result = usePages(projectId, runId, { filters: FILTERS, sort: 'url', cursor: pages.cursor });
  if (result.isPending) return <InlineLoading label="Loading non-indexable pages" />;
  if (result.isError || !result.data) {
    return <InlineError message={errorMessage(result.error, 'Could not load the non-indexable pages.')} onRetry={() => void result.refetch()} />;
  }
  const data = result.data;
  if (data.total === 0) return <p className="text-[13px] text-[var(--text-secondary)]">No analysed page has a technical signal that keeps it out of search indexes.</p>;
  return (
    <div className="space-y-2">
      <ul className="divide-y divide-[var(--border)] rounded-[8px] border border-[var(--border)]" aria-label="Non-indexable pages">
        {data.items.map((item) => (
          <li key={item.id}>
            <Link to={pageHref(item.id)} className="block space-y-1 px-3 py-2.5 hover:bg-[var(--surface-subtle)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--accent)]">
              <span className="block break-all font-mono text-[12px] text-[var(--text-primary)]">{item.url}</span>
              {item.title && <span className="block truncate text-[12px] text-[var(--text-secondary)]">{item.title}</span>}
              <span className="block text-[12px] text-[var(--text-secondary)]">
                {item.indexability_reasons?.length ? item.indexability_reasons.map(indexabilityReason).join(' · ') : 'No reason was recorded'}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <Pager label="Non-indexable pages" pageNumber={pages.pageNumber} pageSize={SIZE} total={data.total} hasMore={data.hasMore}
        snapshot={data.snapshot} onPrevious={pages.previous} onNext={() => data.nextCursor && pages.next(data.nextCursor)} />
    </div>
  );
}
