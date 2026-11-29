import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Search } from 'lucide-react';
import { Input } from '@/src/components/ui/input';
import { Button } from '@/src/components/ui/button';
import type { AuditFinding, AuditPage, BoundedList } from '@/src/lib/api/auditApi';
import { formatDateTime } from '@/src/lib/utils';
import { applyPageFilters, EMPTY_PAGE_FILTERS, findingsPerPage, type PageFilters } from '../model';
import { NoFilterResults, TruncationNotice } from './states';

type Props = {
  pages: BoundedList<AuditPage>;
  findings: AuditFinding[];
  pageHref: (pageId: string) => string;
};

function status(page: AuditPage): string {
  return page.httpStatus === null ? 'Not reported' : String(page.httpStatus);
}

export function PagesTab({ pages, findings, pageHref }: Props) {
  const [filters, setFilters] = useState<PageFilters>(EMPTY_PAGE_FILTERS);
  const counts = findingsPerPage(findings);
  const shown = applyPageFilters(pages.items, counts, filters);
  const filtered = filters.query.trim() !== '' || filters.onlyWithFindings;

  if (pages.total === 0) {
    return <p className="text-[13px] text-[var(--text-secondary)]">No pages were stored for this analysis.</p>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden="true" />
          <Input value={filters.query} onChange={(event) => setFilters({ ...filters, query: event.target.value })}
            placeholder="Search URL or page title" aria-label="Search pages" className="h-8 pl-8 text-[13px]" />
        </div>
        <label className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
          <input type="checkbox" checked={filters.onlyWithFindings}
            onChange={(event) => setFilters({ ...filters, onlyWithFindings: event.target.checked })} />
          Only pages with findings
        </label>
        <label className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
          Sort by
          <select value={filters.sort} onChange={(event) => setFilters({ ...filters, sort: event.target.value as PageFilters['sort'] })}
            className="h-8 rounded-[7px] border border-[var(--border)] bg-[var(--bg)] px-2 text-[13px] text-[var(--text-primary)]">
            <option value="url">URL</option>
            <option value="findings">Most findings</option>
            <option value="words">Most words</option>
          </select>
        </label>
      </div>
      {pages.truncated && <TruncationNotice shown={pages.items.length} total={pages.total} />}
      {shown.length === 0 && filtered ? (
        <NoFilterResults what="pages" onReset={() => setFilters(EMPTY_PAGE_FILTERS)} />
      ) : (
        <>
        <div className="relative hidden overflow-x-auto rounded-[8px] border border-[var(--border)] lg:block">
          <table className="w-full min-w-[760px] text-left text-[13px]">
            <caption className="sr-only">Analysed pages</caption>
            <thead className="bg-[var(--surface-subtle)] text-[12px] text-[var(--text-muted)]">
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
              {shown.map((page) => (
                <tr key={page.id}>
                  <td className="max-w-[300px] px-3 py-2.5">
                    <div className="truncate font-mono text-[12px] text-[var(--text-primary)]" title={page.url}>{page.url}</div>
                    <div className="truncate text-[12px] text-[var(--text-muted)]">{page.title ?? 'No title found'}</div>
                  </td>
                  <td className="px-3 py-2.5 tabular-nums">{status(page)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{page.wordCount}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{page.internalLinkCount}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{page.externalLinkCount}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{counts.get(page.id) ?? 0}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-[12px] text-[var(--text-muted)]">{formatDateTime(page.fetchedAt)}</td>
                  <td className="px-3 py-2.5 text-right">
                    <Button asChild size="sm" variant="outline"><Link to={pageHref(page.id)}>Inspect<span className="sr-only">: {page.url}</span></Link></Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="space-y-2 lg:hidden" aria-label="Analysed pages">
          {shown.map((page) => (
            <li key={page.id}>
              <Link to={pageHref(page.id)} className="block space-y-2 rounded-[8px] border border-[var(--border)] p-3 hover:bg-[var(--surface-subtle)]">
                <div className="min-w-0">
                  <div className="break-all font-mono text-[12px] text-[var(--text-primary)]">{page.url}</div>
                  <div className="text-[12px] text-[var(--text-muted)]">{page.title ?? 'No title found'}</div>
                </div>
                <dl className="grid grid-cols-3 gap-2 text-[12px]">
                  <div><dt className="text-[var(--text-muted)]">HTTP</dt><dd className="tabular-nums text-[var(--text-primary)]">{status(page)}</dd></div>
                  <div><dt className="text-[var(--text-muted)]">Words</dt><dd className="tabular-nums text-[var(--text-primary)]">{page.wordCount}</dd></div>
                  <div><dt className="text-[var(--text-muted)]">Findings</dt><dd className="tabular-nums text-[var(--text-primary)]">{counts.get(page.id) ?? 0}</dd></div>
                  <div><dt className="text-[var(--text-muted)]">Internal links</dt><dd className="tabular-nums text-[var(--text-primary)]">{page.internalLinkCount}</dd></div>
                  <div><dt className="text-[var(--text-muted)]">External links</dt><dd className="tabular-nums text-[var(--text-primary)]">{page.externalLinkCount}</dd></div>
                  <div><dt className="text-[var(--text-muted)]">Fetched</dt><dd className="text-[var(--text-primary)]">{formatDateTime(page.fetchedAt)}</dd></div>
                </dl>
              </Link>
            </li>
          ))}
        </ul>
        </>
      )}
    </div>
  );
}
