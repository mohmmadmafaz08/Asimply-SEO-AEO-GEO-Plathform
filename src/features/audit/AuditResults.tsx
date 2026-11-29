import type { UseQueryResult } from '@tanstack/react-query';
import { ErrorState } from '@/src/components/shared/States';
import type { AnalysisRun } from '@/src/lib/api/analysisApi';
import type { AuditFinding, AuditPage, BoundedList } from '@/src/lib/api/auditApi';
import type { AuditSearch, AuditSearchChange, AuditTabId } from './auditParams';
import { OverviewTab } from './components/OverviewTab';
import { IssuesTab } from './components/IssuesTab';
import { PagesTab } from './components/PagesTab';
import { FindingDetail } from './components/FindingDetail';
import { PageDetail } from './components/PageDetail';
import { AuditSkeleton } from './components/states';

type Props = {
  tab: AuditTabId;
  run: AnalysisRun;
  findings: UseQueryResult<BoundedList<AuditFinding>>;
  pages: UseQueryResult<BoundedList<AuditPage>>;
  search: AuditSearch;
  href: (tab: AuditTabId, state?: Partial<AuditSearch>) => string;
  update: (change: AuditSearchChange) => void;
};

/** Results of one successful run. Every number comes from that run's stored rows. */
export function AuditResults({ tab, run, findings, pages, search, href, update }: Props) {
  if (findings.isPending || pages.isPending) return <AuditSkeleton />;
  if (findings.isError || pages.isError) {
    const error = findings.error ?? pages.error;
    return (
      <ErrorState title="Could not load audit results"
        message={error instanceof Error ? error.message : 'The results of this analysis could not be loaded.'}
        onRetry={() => { void findings.refetch(); void pages.refetch(); }} />
    );
  }

  // Detail links keep the current tab, run and filters, so closing a panel returns to the same view.
  const keep = { runId: search.runId, filters: search.filters, pageNumber: search.pageNumber };
  const findingHref = (findingId: string) => href(tab, { ...keep, findingId });
  const pageHref = (pageId: string) => href(tab, { ...keep, pageId });
  const openFinding = search.findingId ? findings.data.items.find((item) => item.id === search.findingId) ?? null : null;
  const openPage = search.pageId ? pages.data.items.find((item) => item.id === search.pageId) ?? null : null;

  return (
    <>
      {tab === 'overview' && (
        <OverviewTab run={run} findings={findings.data} issuesHref={href('issues', { runId: search.runId })} findingHref={findingHref} />
      )}
      {tab === 'issues' && (
        <IssuesTab findings={findings.data} filters={search.filters} pageNumber={search.pageNumber}
          onFiltersChange={(change) => update((latest) => ({ filters: change(latest.filters), pageNumber: 1, findingId: null }))}
          onPageChange={(pageNumber) => update({ pageNumber })} findingHref={findingHref} />
      )}
      {tab === 'pages' && <PagesTab pages={pages.data} findings={findings.data.items} pageHref={pageHref} />}

      {search.findingId && (
        <FindingDetail finding={openFinding}
          pageHref={openFinding ? href(tab, { ...keep, pageId: openFinding.pageId }) : null}
          onClose={() => update({ findingId: null })} />
      )}
      {search.pageId && !search.findingId && (
        <PageDetail page={openPage} findings={findings.data.items} findingHref={(findingId) => href(tab, { ...keep, findingId })}
          onClose={() => update({ pageId: null })} />
      )}
    </>
  );
}
