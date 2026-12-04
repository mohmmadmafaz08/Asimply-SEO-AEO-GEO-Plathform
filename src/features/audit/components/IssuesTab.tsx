import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/src/components/ui/button';
import { ErrorState } from '@/src/components/shared/States';
import type { AuditFinding } from '@/src/lib/api/auditSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { CATEGORY_LABELS, type FindingFilters, findingQuery } from '../model';
import type { FiltersChange } from '../auditParams';
import { useCursorPages } from '../cursorPages';
import { useDebounced } from '../useDebounced';
import { AuditQueryError, errorMessage, useFindings } from '../useAudit';
import { IssueFilters, resetFilters } from './IssueFilters';
import { AttributionNote, Pager, SeverityPill } from './primitives';
import { InlineLoading, NoFilterResults, Notice, ZeroFindings } from './states';

export const ISSUES_PAGE_SIZE = 25;

type Props = {
  projectId: string;
  runId: string;
  scope: 'homepage' | 'site';
  /** Findings stored for the run (all sources), from the overview. */
  runTotal: number;
  filters: FindingFilters;
  onFiltersChange: (change: FiltersChange) => void;
  findingHref: (findingId: string) => string;
};

/** A page finding names its page; a site finding lists how many pages it covers. */
const location = (finding: AuditFinding) => finding.page?.url ?? `${finding.affected_pages} ${finding.affected_pages === 1 ? 'page' : 'pages'} (site-wide)`;

function FindingRows({ items, findingHref }: { items: AuditFinding[]; findingHref: (id: string) => string }) {
  return (
    <>
      <div className="relative hidden overflow-x-auto rounded-[8px] border border-[var(--border)] xl:block">
        <table className="w-full text-left text-[13px]">
          <caption className="sr-only">Findings</caption>
          <thead className="bg-[var(--surface-subtle)] text-[12px] text-[var(--text-secondary)]">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Issue</th>
              <th scope="col" className="px-3 py-2 font-medium">Severity</th>
              <th scope="col" className="px-3 py-2 font-medium">Category</th>
              <th scope="col" className="px-3 py-2 font-medium">Affected page</th>
              <th scope="col" className="px-3 py-2 font-medium">Rule</th>
              <th scope="col" className="px-3 py-2 font-medium">Detected</th>
              <th scope="col" className="px-3 py-2"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {items.map((finding) => (
              <tr key={finding.id}>
                <td className="px-3 py-2.5 font-medium text-[var(--text-primary)]">
                  <div>{finding.title}</div>
                  <AttributionNote attribution={finding.attribution} />
                </td>
                <td className="px-3 py-2.5"><SeverityPill severity={finding.severity} /></td>
                <td className="px-3 py-2.5 text-[var(--text-secondary)]">{CATEGORY_LABELS[finding.category]}</td>
                <td className="max-w-[260px] truncate px-3 py-2.5 font-mono text-[12px] text-[var(--text-secondary)]" title={location(finding)}>{location(finding)}</td>
                <td className="px-3 py-2.5 font-mono text-[11px] text-[var(--text-secondary)]">{finding.rule_id}</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-[12px] text-[var(--text-secondary)]">{formatDateTime(finding.detected_at)}</td>
                <td className="px-3 py-2.5 text-right">
                  <Button asChild size="sm" variant="outline"><Link to={findingHref(finding.id)}>Details<span className="sr-only">: {finding.title}</span></Link></Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 xl:hidden" aria-label="Findings">
        {items.map((finding) => (
          <li key={finding.id}>
            <Link to={findingHref(finding.id)} className="block space-y-1.5 rounded-[8px] border border-[var(--border)] p-3 hover:bg-[var(--surface-subtle)]">
              <div className="flex flex-wrap items-center gap-2">
                <SeverityPill severity={finding.severity} />
                <span className="text-[13px] font-medium text-[var(--text-primary)]">{finding.title}</span>
              </div>
              <p className="text-[12px] text-[var(--text-secondary)]">{CATEGORY_LABELS[finding.category]} <AttributionNote attribution={finding.attribution} /></p>
              <p className="break-all font-mono text-[11px] text-[var(--text-secondary)]">{location(finding)}</p>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

export function IssuesTab({ projectId, runId, scope, runTotal, filters, onFiltersChange, findingHref }: Props) {
  const query = findingQuery({ ...filters, query: useDebounced(filters.query) });
  // Any change of run, filters or sort starts again at page 1 (the cursor belongs to the old inputs).
  const pages = useCursorPages(JSON.stringify([runId, query, filters.sort]));
  const findings = useFindings(projectId, runId, { filters: query, sort: filters.sort, cursor: pages.cursor, limit: ISSUES_PAGE_SIZE });
  const staleCursor = findings.error instanceof AuditQueryError && findings.error.code === 'INVALID_CURSOR';
  useEffect(() => {
    if (staleCursor) pages.reset();
  }, [staleCursor, pages]);

  if (runTotal === 0) return <ZeroFindings scope={scope} />;
  const data = findings.data;

  return (
    <div className="space-y-4">
      <IssueFilters filters={filters} scope={scope} onChange={onFiltersChange} />
      {findings.isPending ? (
        <InlineLoading label="Loading findings" />
      ) : findings.isError || !data ? (
        <ErrorState message={errorMessage(findings.error, 'Could not load findings.')} onRetry={() => void findings.refetch()} />
      ) : (
        <>
          <p className="text-[12px] text-[var(--text-secondary)]" aria-live="polite">{data.total} of {runTotal} findings</p>
          {data.snapshot === 'live' && <Notice>This analysis is still running, so findings and counts can change while you browse.</Notice>}
          {data.total === 0 ? (
            <NoFilterResults onReset={() => onFiltersChange(resetFilters)} />
          ) : (
            <>
              <FindingRows items={data.items} findingHref={findingHref} />
              <Pager label="Findings pages" pageNumber={pages.pageNumber} pageSize={ISSUES_PAGE_SIZE} total={data.total} hasMore={data.hasMore}
                snapshot={data.snapshot} onPrevious={pages.previous} onNext={() => data.nextCursor && pages.next(data.nextCursor)} />
            </>
          )}
        </>
      )}
    </div>
  );
}
