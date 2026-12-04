import { useEffect } from 'react';
import { ErrorState } from '@/src/components/shared/States';
import type { AuditOverview } from '@/src/lib/api/auditSchemas';
import type { FiltersChange } from '../auditParams';
import { useCursorPages } from '../cursorPages';
import { sourceCounts, storedCounts } from '../issueFacets';
import { type FindingFilters, findingQuery, refinementCount } from '../model';
import { useDebounced } from '../useDebounced';
import { AuditQueryError, errorMessage, useFindingFacets, useFindings } from '../useAudit';
import { FacetRail } from './FacetRail';
import { FilterSheet } from './FilterSheet';
import { FindingTable } from './FindingTable';
import { ActiveFilters, IssueToolbar, resetFilters } from './IssueFilters';
import { Pager } from './primitives';
import { SourceSwitch } from './SourceSwitch';
import { InlineLoading, NoFilterResults, Notice, ZeroFindings } from './states';

export const ISSUES_PAGE_SIZE = 25;

type Props = {
  projectId: string;
  runId: string;
  scope: 'homepage' | 'site';
  overview: AuditOverview;
  filters: FindingFilters;
  onFiltersChange: (change: FiltersChange) => void;
  findingHref: (findingId: string) => string;
};

const plural = (count: number, one: string, many: string) => `${count.toLocaleString('en')} ${count === 1 ? one : many}`;

/** What the run stored, by source, and what it detected but could not store. */
function StoredLine({ overview }: { overview: AuditOverview }) {
  const stored = storedCounts(overview);
  return (
    <div className="space-y-1">
      <p className="text-[13px] text-[var(--text-secondary)]">
        <span className="font-medium text-[var(--text-primary)]">{plural(stored.website, 'website issue', 'website issues')}</span>
        {' · '}{plural(stored.limitations, 'analysis limitation', 'analysis limitations')} stored for this analysis
      </p>
      {stored.omitted > 0 && (
        <Notice>
          {plural(stored.omitted, 'further site-wide finding was', 'further site-wide findings were')} detected but not stored
          {stored.detected !== null && ` (${stored.detected.toLocaleString('en')} detected, at most 1,000 kept)`}, so the list and counts below do not include {stored.omitted === 1 ? 'it' : 'them'}.
        </Notice>
      )}
    </div>
  );
}

export function IssuesTab({ projectId, runId, scope, overview, filters, onFiltersChange, findingHref }: Props) {
  const query = findingQuery({ ...filters, query: useDebounced(filters.query) });
  // Any change of run, filters or sort starts again at page 1 (the cursor belongs to the old inputs).
  const pages = useCursorPages(JSON.stringify([runId, query, filters.sort]));
  const findings = useFindings(projectId, runId, { filters: query, sort: filters.sort, cursor: pages.cursor, limit: ISSUES_PAGE_SIZE });
  const facetQuery = useFindingFacets(projectId, runId, query);
  const staleCursor = findings.error instanceof AuditQueryError && findings.error.code === 'INVALID_CURSOR';
  useEffect(() => {
    if (staleCursor) pages.reset();
  }, [staleCursor, pages]);

  if (overview.counts.findings_total === 0) return <ZeroFindings scope={scope} />;
  const data = findings.data;
  const facets = { data: facetQuery.data, isError: facetQuery.isError, error: facetQuery.error, retry: () => void facetQuery.refetch() };
  const rail = { filters, facets, scope, onChange: onFiltersChange };
  const first = (pages.pageNumber - 1) * ISSUES_PAGE_SIZE + 1;

  return (
    <div className="space-y-4">
      <StoredLine overview={overview} />
      <SourceSwitch source={filters.source} counts={facetQuery.data ? sourceCounts(facetQuery.data) : null} onChange={onFiltersChange} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[232px_minmax(0,1fr)]">
        <aside className="hidden xl:block" aria-label="Filters"><FacetRail {...rail} /></aside>
        <div className="min-w-0 space-y-3">
          <IssueToolbar filters={filters} onChange={onFiltersChange} filtersButton={<FilterSheet {...rail} active={refinementCount(filters)} />} />
          <ActiveFilters filters={filters} onChange={onFiltersChange} />
          {findings.isPending ? (
            <InlineLoading label="Loading findings" />
          ) : findings.isError || !data ? (
            <ErrorState message={errorMessage(findings.error, 'Could not load findings.')} onRetry={() => void findings.refetch()} />
          ) : (
            <>
              <p className="text-[12px] text-[var(--text-secondary)]" aria-live="polite">
                {data.total === 0 ? 'No matching findings'
                  : `Showing ${first.toLocaleString('en')}–${(first + data.items.length - 1).toLocaleString('en')} of ${plural(data.total, 'matching finding', 'matching findings')}`}
              </p>
              {data.snapshot === 'live' && <Notice>This analysis is still running, so findings and counts can change while you browse.</Notice>}
              {data.total === 0 ? (
                <NoFilterResults onReset={() => onFiltersChange(resetFilters)} />
              ) : (
                <>
                  <FindingTable items={data.items} findingHref={findingHref} />
                  <Pager label="Findings pages" pageNumber={pages.pageNumber} pageSize={ISSUES_PAGE_SIZE} total={data.total} hasMore={data.hasMore}
                    snapshot={data.snapshot} onPrevious={pages.previous} onNext={() => data.nextCursor && pages.next(data.nextCursor)} />
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
