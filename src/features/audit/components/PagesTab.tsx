import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search } from 'lucide-react';
import { Input } from '@/src/components/ui/input';
import { Button } from '@/src/components/ui/button';
import { ErrorState } from '@/src/components/shared/States';
import type { PageFilters, PageSort } from '@/src/lib/api/auditApi';
import type { AuditPageItem } from '@/src/lib/api/auditSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { useCursorPages } from '../cursorPages';
import { useDebounced } from '../useDebounced';
import { AuditQueryError, errorMessage, usePages } from '../useAudit';
import { Pager } from './primitives';
import { InlineLoading, NoFilterResults } from './states';

export const PAGES_PAGE_SIZE = 25;

type Props = { projectId: string; runId: string; pageHref: (pageId: string) => string };
type Controls = { query: string; onlyWithFindings: boolean; sort: Exclude<PageSort, 'http_status'> };
const EMPTY_CONTROLS: Controls = { query: '', onlyWithFindings: false, sort: 'url' };

function status(page: AuditPageItem): string {
  if (page.fetch_status === 'failed') return 'Not fetched';
  return page.http_status === null ? 'Not reported' : String(page.http_status);
}

/** The page's own website findings, and site-wide findings that list it, apart. */
function FindingCount({ page }: { page: AuditPageItem }) {
  return (
    <span className="tabular-nums">
      {page.findings}
      {page.site_findings > 0 && <span className="ml-1 text-[11px] text-[var(--text-secondary)]">+{page.site_findings} site-wide</span>}
    </span>
  );
}

function PageRows({ items, pageHref }: { items: AuditPageItem[]; pageHref: (id: string) => string }) {
  return (
    <>
      <div className="relative hidden overflow-x-auto rounded-[8px] border border-[var(--border)] lg:block">
        <table className="w-full min-w-[760px] text-left text-[13px]">
          <caption className="sr-only">Analysed pages</caption>
          <thead className="bg-[var(--surface-subtle)] text-[12px] text-[var(--text-secondary)]">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Page</th>
              <th scope="col" className="px-3 py-2 font-medium">HTTP</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Words</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Internal links</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">External links</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Findings</th>
              <th scope="col" className="px-3 py-2 font-medium">Fetched</th>
              <th scope="col" className="px-3 py-2"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {items.map((page) => (
              <tr key={page.id}>
                <td className="max-w-[300px] px-3 py-2.5">
                  <div className="truncate font-mono text-[12px] text-[var(--text-primary)]" title={page.url}>{page.url}</div>
                  <div className="truncate text-[12px] text-[var(--text-secondary)]">{page.title ?? 'No title found'}</div>
                </td>
                <td className="px-3 py-2.5 tabular-nums">{status(page)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{page.word_count}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{page.internal_link_count}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{page.external_link_count}</td>
                <td className="px-3 py-2.5 text-right"><FindingCount page={page} /></td>
                <td className="whitespace-nowrap px-3 py-2.5 text-[12px] text-[var(--text-secondary)]">{formatDateTime(page.fetched_at)}</td>
                <td className="px-3 py-2.5 text-right">
                  <Button asChild size="sm" variant="outline"><Link to={pageHref(page.id)}>Inspect<span className="sr-only">: {page.url}</span></Link></Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 lg:hidden" aria-label="Analysed pages">
        {items.map((page) => (
          <li key={page.id}>
            <Link to={pageHref(page.id)} className="block space-y-2 rounded-[8px] border border-[var(--border)] p-3 hover:bg-[var(--surface-subtle)]">
              <div className="min-w-0">
                <div className="break-all font-mono text-[12px] text-[var(--text-primary)]">{page.url}</div>
                <div className="text-[12px] text-[var(--text-secondary)]">{page.title ?? 'No title found'}</div>
              </div>
              <dl className="grid grid-cols-3 gap-2 text-[12px]">
                <div><dt className="text-[var(--text-secondary)]">HTTP</dt><dd className="tabular-nums text-[var(--text-primary)]">{status(page)}</dd></div>
                <div><dt className="text-[var(--text-secondary)]">Words</dt><dd className="tabular-nums text-[var(--text-primary)]">{page.word_count}</dd></div>
                <div><dt className="text-[var(--text-secondary)]">Findings</dt><dd className="text-[var(--text-primary)]"><FindingCount page={page} /></dd></div>
                <div><dt className="text-[var(--text-secondary)]">Internal links</dt><dd className="tabular-nums text-[var(--text-primary)]">{page.internal_link_count}</dd></div>
                <div><dt className="text-[var(--text-secondary)]">External links</dt><dd className="tabular-nums text-[var(--text-primary)]">{page.external_link_count}</dd></div>
                <div><dt className="text-[var(--text-secondary)]">Fetched</dt><dd className="text-[var(--text-primary)]">{formatDateTime(page.fetched_at)}</dd></div>
              </dl>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

export function PagesTab({ projectId, runId, pageHref }: Props) {
  const [controls, setControls] = useState<Controls>(EMPTY_CONTROLS);
  const text = useDebounced(controls.query);
  const filters: PageFilters = { q: text.trim() || undefined, has_findings: controls.onlyWithFindings || undefined };
  const pages = useCursorPages(JSON.stringify([runId, filters, controls.sort]));
  const result = usePages(projectId, runId, { filters, sort: controls.sort, cursor: pages.cursor });
  const staleCursor = result.error instanceof AuditQueryError && result.error.code === 'INVALID_CURSOR';
  useEffect(() => {
    if (staleCursor) pages.reset();
  }, [staleCursor, pages]);
  const filtered = text.trim() !== '' || controls.onlyWithFindings;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-secondary)]" aria-hidden="true" />
          <Input value={controls.query} maxLength={200} onChange={(event) => setControls({ ...controls, query: event.target.value })}
            placeholder="Search URL or page title" aria-label="Search pages" className="h-8 pl-8 text-[13px]" />
        </div>
        <label className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
          <input type="checkbox" checked={controls.onlyWithFindings}
            onChange={(event) => setControls({ ...controls, onlyWithFindings: event.target.checked })} />
          Only pages with findings
        </label>
        <label className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
          Sort by
          <select value={controls.sort} onChange={(event) => setControls({ ...controls, sort: event.target.value as Controls['sort'] })}
            className="h-8 rounded-[7px] border border-[var(--border)] bg-[var(--bg)] px-2 text-[13px] text-[var(--text-primary)]">
            <option value="url">URL</option>
            <option value="findings">Most findings</option>
            <option value="words">Most words</option>
          </select>
        </label>
      </div>
      {result.isPending ? (
        <InlineLoading label="Loading analysed pages" />
      ) : result.isError || !result.data ? (
        <ErrorState message={errorMessage(result.error, 'Could not load analysed pages.')} onRetry={() => void result.refetch()} />
      ) : result.data.total === 0 ? (
        filtered
          ? <NoFilterResults what="pages" onReset={() => setControls(EMPTY_CONTROLS)} />
          : <p className="text-[13px] text-[var(--text-secondary)]">No pages were stored for this analysis.</p>
      ) : (
        <>
          <p className="text-[12px] text-[var(--text-secondary)]" aria-live="polite">{result.data.total} pages</p>
          <PageRows items={result.data.items} pageHref={pageHref} />
          <Pager label="Analysed pages" pageNumber={pages.pageNumber} pageSize={PAGES_PAGE_SIZE} total={result.data.total}
            hasMore={result.data.hasMore} snapshot={result.data.snapshot} onPrevious={pages.previous}
            onNext={() => result.data?.nextCursor && pages.next(result.data.nextCursor)} />
        </>
      )}
    </div>
  );
}
