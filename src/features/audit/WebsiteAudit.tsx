import { useEffect, useRef } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { Button } from '@/src/components/ui/button';
import { EmptyState, ErrorState } from '@/src/components/shared/States';
import { cn } from '@/src/lib/utils';
import { canEditProject, useWorkspace } from '@/src/features/workspace/ProjectWorkspace';
import { useAnalysisRuns, useStartAnalysis } from '@/src/features/analysis/useAnalysisRuns';
import { siteAnalysisOffered } from '@/src/features/analysis/siteAnalysisFlag';
import { applyAuditChange, AUDIT_TABS, type AuditSearch, type AuditSearchChange, auditPath, type AuditTabId, isAuditTab, parseAuditSearch } from './auditParams';
import { selectRun } from './model';
import { useAuditRun, useRefreshHistoryOnRunChange } from './useAudit';
import { AuditHeader } from './components/AuditHeader';
import { AuditSkeleton } from './components/states';
import { AuditResults } from './AuditResults';
import { HistoryTab } from './components/HistoryTab';
import { CompareView } from './components/CompareView';

export function WebsiteAudit() {
  const { project, role } = useWorkspace();
  const { tab } = useParams();
  const [params, setParams] = useSearchParams();
  const search = parseAuditSearch(params);
  const runs = useAnalysisRuns(project.id);
  const start = useStartAnalysis(project.id);
  useRefreshHistoryOnRunChange(project.id, runs.data);
  const selection = selectRun(runs.data?.latestSucceeded ?? null, search.runId);
  const run = useAuditRun(project.id, selection.runId);
  const nav = useRef<HTMLElement>(null);
  // Six tabs scroll sideways on small screens: keep the current one in view (the strip only, never the page).
  useEffect(() => {
    const strip = nav.current;
    const current = strip?.querySelector<HTMLElement>('[aria-current="page"]');
    if (strip && current) strip.scrollLeft = Math.max(0, current.offsetLeft - (strip.clientWidth - current.offsetWidth) / 2);
  }, [tab, runs.isPending]);

  // /audit/compare is part of Analysis History (M4.8), not a tab of its own.
  const comparing = tab === 'compare';
  if (tab !== undefined && !comparing && !isAuditTab(tab)) return <Navigate to={auditPath(project.id)} replace />;
  const activeTab: AuditTabId = comparing ? 'history' : isAuditTab(tab) ? tab : 'overview';
  const canStart = canEditProject(role);

  const href = (tabId: AuditTabId, state: Partial<AuditSearch> = {}) =>
    auditPath(project.id, tabId, { runId: search.runId, ...state });
  // Changes apply to the current URL, not this render's copy: React Router re-renders in a
  // transition, so a fast second change (clear search, then click a chip) would otherwise
  // be computed from stale state and undo the first. BrowserRouter updates history synchronously.
  const update = (change: AuditSearchChange) =>
    setParams(applyAuditChange(new URLSearchParams(window.location.search), change), { replace: true });

  if (runs.isPending) return <AuditSkeleton />;
  if (runs.isError) {
    return (
      <ErrorState title="Could not load the website audit"
        message={runs.error instanceof Error ? runs.error.message : 'Analysis data could not be loaded.'}
        onRetry={() => void runs.refetch()} />
    );
  }
  const summary = runs.data;

  const body = () => {
    if (comparing) return <CompareView projectId={project.id} />;
    if (activeTab === 'history') {
      return <HistoryTab projectId={project.id} viewedRunId={selection.runId} latestSucceededId={summary.latestSucceeded?.id ?? null}
        runHref={(runId) => auditPath(project.id, 'overview', { runId })} />;
    }
    if (!selection.runId) {
      return summary.active ? (
        <EmptyState title="Analysis in progress" description="Audit results appear here when the first analysis of this website finishes." />
      ) : (
        <EmptyState title="No analysis yet"
          description="Analyse the verified homepage to see audit results, the analysed page and any detected issues."
          actionLabel={canStart ? 'Start analysis' : undefined} onAction={canStart ? () => start.mutate('homepage') : undefined} />
      );
    }
    if (run.isPending) return <AuditSkeleton />;
    if (run.isError) {
      return <ErrorState message={run.error instanceof Error ? run.error.message : 'Could not load the analysis run.'} onRetry={() => void run.refetch()} />;
    }
    if (!run.data) {
      return (
        <EmptyState title="Analysis not available"
          description="This analysis run does not exist for this project, or you do not have access to it."
          secondaryAction={<Button asChild size="sm" variant="outline"><Link to={auditPath(project.id, activeTab)}>Return to latest</Link></Button>} />
      );
    }
    if (run.data.status !== 'succeeded') {
      return (
        <EmptyState title={run.data.status === 'failed' ? 'This analysis failed' : 'This analysis has not finished'}
          description={run.data.errorMessage ?? 'Only successful analyses have results to inspect.'}
          secondaryAction={<Button asChild size="sm" variant="outline"><Link to={auditPath(project.id, activeTab)}>Return to latest</Link></Button>} />
      );
    }
    return (
      <AuditResults tab={activeTab} projectId={project.id} run={run.data} search={search} href={href} update={update} />
    );
  };

  return (
    <div className="space-y-5">
      <AuditHeader domain={project.domain} summary={summary} viewedRun={run.data ?? null}
        isHistorical={selection.isHistorical && Boolean(run.data)} latestHref={auditPath(project.id, activeTab)} historyHref={href('history')}
        canStart={canStart} starting={start.isPending}
        startError={start.error instanceof Error ? start.error.message : null} onStart={() => start.mutate('homepage')}
          onStartSite={siteAnalysisOffered ? () => start.mutate('site') : undefined} />
      <nav ref={nav} aria-label="Website Audit sections" className="relative flex gap-1 overflow-x-auto border-b border-[var(--border)]">
        {AUDIT_TABS.map((item) => (
          <Link key={item.id} to={href(item.id)}
            aria-current={item.id === activeTab ? 'page' : undefined}
            className={cn('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-[13px] font-medium transition-colors',
              item.id === activeTab ? 'border-[var(--accent)] text-[var(--text-primary)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]')}>
            {item.label}
          </Link>
        ))}
      </nav>
      {body()}
    </div>
  );
}
