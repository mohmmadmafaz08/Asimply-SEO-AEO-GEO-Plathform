import { EmptyState, ErrorState } from '@/src/components/shared/States';
import type { AnalysisRun } from '@/src/lib/api/analysisApi';
import type { AuditSearch, AuditSearchChange, AuditTabId } from './auditParams';
import { EMPTY_FILTERS, type FindingFilters } from './model';
import { errorMessage, useAuditOverview } from './useAudit';
import { OverviewTab } from './components/OverviewTab';
import { IssuesTab } from './components/IssuesTab';
import { PagesTab } from './components/PagesTab';
import { FindingDetail } from './components/FindingDetail';
import { PageDetail } from './components/PageDetail';
import { AuditSkeleton } from './components/states';

/** Until the Links tab exists (M4.7e): the confirmed broken-link findings (two 404/410 answers each). */
const BROKEN_LINK_RULES = ['links.internal.broken', 'links.internal.redirects_to_broken'];

type Props = {
  tab: AuditTabId;
  projectId: string;
  run: AnalysisRun;
  search: AuditSearch;
  href: (tab: AuditTabId, state?: Partial<AuditSearch>) => string;
  update: (change: AuditSearchChange) => void;
};

/**
 * Results of one successful run. Every number comes from the server's counts of that run's stored rows;
 * lists are loaded one bounded page at a time by each tab.
 */
export function AuditResults({ tab, projectId, run, search, href, update }: Props) {
  const overview = useAuditOverview(projectId, run.id);
  if (overview.isPending) return <AuditSkeleton />;
  if (overview.isError) {
    return (
      <ErrorState title="Could not load audit results" message={errorMessage(overview.error, 'The results of this analysis could not be loaded.')}
        onRetry={() => void overview.refetch()} />
    );
  }
  if (!overview.data) {
    return <EmptyState title="Analysis not available" description="This analysis run does not exist for this project, or you do not have access to it." />;
  }

  // Detail links keep the current tab, run and filters, so closing a panel returns to the same view.
  const keep = { runId: search.runId, filters: search.filters, pages: search.pages };
  const findingHref = (findingId: string) => href(tab, { ...keep, findingId });
  const pageHref = (pageId: string) => href(tab, { ...keep, pageId });
  const issuesHref = (filters: Partial<FindingFilters> = {}) => href('issues', { runId: search.runId, filters: { ...EMPTY_FILTERS, ...filters } });

  return (
    <>
      {tab === 'overview' && (
        <OverviewTab projectId={projectId} overview={overview.data} findingHref={findingHref} pagesHref={href('pages', { runId: search.runId })}
          issuesHref={issuesHref} brokenLinksHref={issuesHref({ source: 'website', rules: BROKEN_LINK_RULES, evidence: ['confirmed'] })} />
      )}
      {tab === 'issues' && (
        <IssuesTab projectId={projectId} runId={run.id} scope={run.scope} overview={overview.data}
          filters={search.filters} findingHref={findingHref}
          onFiltersChange={(change) => update((latest) => ({ filters: change(latest.filters), findingId: null }))} />
      )}
      {tab === 'pages' && (
        <PagesTab projectId={projectId} runId={run.id} overview={overview.data} filters={search.pages} pageHref={pageHref}
          onFiltersChange={(change) => update((latest) => ({ pages: change(latest.pages), pageId: null }))} />
      )}

      {search.findingId && (
        <FindingDetail projectId={projectId} runId={run.id} findingId={search.findingId} pageHref={pageHref}
          onClose={() => update({ findingId: null })} />
      )}
      {search.pageId && !search.findingId && (
        <PageDetail projectId={projectId} runId={run.id} pageId={search.pageId} findingHref={findingHref} pageHref={pageHref}
          onClose={() => update({ pageId: null })} />
      )}
    </>
  );
}
