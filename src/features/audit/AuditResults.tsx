import { EmptyState, ErrorState } from '@/src/components/shared/States';
import type { AnalysisRun } from '@/src/lib/api/analysisApi';
import type { AuditSearch, AuditSearchChange, AuditTabId } from './auditParams';
import { EMPTY_LINK_FILTERS } from './linkOutcomes';
import { EMPTY_FILTERS, type FindingFilters } from './model';
import { errorMessage, useAuditOverview } from './useAudit';
import { OverviewTab } from './components/OverviewTab';
import { IssuesTab } from './components/IssuesTab';
import { PagesTab } from './components/PagesTab';
import { LinksTab } from './components/LinksTab';
import { FindingDetail } from './components/FindingDetail';
import { PageDetail } from './components/PageDetail';
import { TargetDetail } from './components/TargetDetail';
import { AuditSkeleton } from './components/states';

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
  const keep = { runId: search.runId, filters: search.filters, pages: search.pages, links: search.links };
  const findingHref = (findingId: string) => href(tab, { ...keep, findingId });
  const pageHref = (pageId: string) => href(tab, { ...keep, pageId });
  const targetHref = (targetId: number) => href(tab, { ...keep, targetId });
  const issuesHref = (filters: Partial<FindingFilters> = {}) => href('issues', { runId: search.runId, filters: { ...EMPTY_FILTERS, ...filters } });
  // Confirmed broken targets: each answered 404 or 410 on two checks at least 30 seconds apart.
  const brokenLinksHref = href('links', { runId: search.runId, links: { ...EMPTY_LINK_FILTERS, groups: ['confirmed_broken'] } });

  return (
    <>
      {tab === 'overview' && (
        <OverviewTab projectId={projectId} overview={overview.data} findingHref={findingHref} pagesHref={href('pages', { runId: search.runId })}
          issuesHref={issuesHref} brokenLinksHref={brokenLinksHref} />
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
      {tab === 'links' && (
        <LinksTab projectId={projectId} runId={run.id} overview={overview.data} filters={search.links} targetHref={targetHref}
          onFiltersChange={(change) => update((latest) => ({ links: change(latest.links), targetId: null }))} />
      )}

      {search.findingId && (
        <FindingDetail projectId={projectId} runId={run.id} findingId={search.findingId} pageHref={pageHref}
          onClose={() => update({ findingId: null })} />
      )}
      {search.pageId && !search.findingId && (
        <PageDetail projectId={projectId} runId={run.id} pageId={search.pageId} findingHref={findingHref} pageHref={pageHref}
          onClose={() => update({ pageId: null })} />
      )}
      {search.targetId && !search.pageId && !search.findingId && (
        <TargetDetail projectId={projectId} runId={run.id} targetId={search.targetId} pageHref={pageHref}
          rulesHref={(rules) => issuesHref({ source: 'website', rules })} onClose={() => update({ targetId: null })} />
      )}
    </>
  );
}
