import { Link } from 'react-router-dom';
import { useCursorPages } from '../cursorPages';
import { errorMessage, usePageInlinks } from '../useAudit';
import { Pager } from './primitives';
import { InlineError, InlineLoading } from './states';

const SIZE = 25;

/** The fetched pages of the run that link to a page (audit_page_inlinks), one bounded page at a time. */
export function InlinksList({ projectId, runId, pageId, pageHref }: { projectId: string; runId: string; pageId: string; pageHref: (id: string) => string }) {
  const pages = useCursorPages(`${runId}:${pageId}:inlinks`);
  const result = usePageInlinks(projectId, runId, pageId, pages.cursor);
  if (result.isPending) return <InlineLoading label="Loading the pages linking here" />;
  if (result.isError || !result.data) return <InlineError message={errorMessage(result.error, 'Could not load the linking pages.')} onRetry={() => void result.refetch()} />;
  const data = result.data;
  return (
    <div className="space-y-2">
      <ul className="divide-y divide-line border-y border-line" aria-label="Pages linking here">
        {data.items.map((item) => (
          <li key={item.id}>
            <Link to={pageHref(item.id)} className="flex items-start gap-3 px-1 py-2 transition-colors hover:bg-hover -outline-offset-2">
              <span className="min-w-0 flex-1">
                <span className="block break-all font-mono text-xs text-primary">{item.url}</span>
                {item.title && <span className="block truncate text-xs text-secondary">{item.title}</span>}
              </span>
              <span className="shrink-0 text-xs tabular-nums text-secondary">{item.occurrences} {item.occurrences === 1 ? 'link' : 'links'}</span>
            </Link>
          </li>
        ))}
      </ul>
      <Pager label="Pages linking here" pageNumber={pages.pageNumber} pageSize={SIZE} total={data.total} hasMore={data.hasMore} snapshot={data.snapshot}
        onPrevious={pages.previous} onNext={() => data.nextCursor && pages.next(data.nextCursor)} />
    </div>
  );
}
