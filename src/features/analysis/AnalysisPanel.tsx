import { ErrorState } from '@/src/components/shared/States';
import { Section } from '@/src/components/shared/Section';
import { Skeleton } from '@/src/components/ui/skeleton';
import { auditPath } from '@/src/features/audit/auditParams';
import { severityCountsFrom } from '@/src/features/audit/model';
import { useAuditOverview } from '@/src/features/audit/useAudit';
import { AnalysisPanelView } from './AnalysisPanelView';
import { useAnalysisRuns, useStartAnalysis } from './useAnalysisRuns';

export function AnalysisPanel({ projectId, canStart }: { projectId: string; canStart: boolean }) {
  const runs = useAnalysisRuns(projectId);
  const start = useStartAnalysis(projectId);
  // The server's counts of website findings (the cached overview the Website Audit also uses).
  const overview = useAuditOverview(projectId, runs.data?.latestSucceeded?.id ?? null);
  const severity = overview.isError || overview.data === null ? undefined
    : overview.data ? severityCountsFrom(overview.data.counts.by_severity) : null;

  return (
    <Section title="Website analysis" description="Fetches your verified homepage and checks it with fixed rules. Runs in the background and is saved.">
      {runs.isPending ? (
        <div className="space-y-3" role="status" aria-label="Loading analysis">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-[78px] w-full" />
        </div>
      ) : runs.isError ? (
        <ErrorState
          title="Could not load analysis"
          message={runs.error instanceof Error ? runs.error.message : 'Could not load analysis runs.'}
          onRetry={() => void runs.refetch()}
        />
      ) : (
        <AnalysisPanelView
          summary={runs.data}
          canStart={canStart}
          starting={start.isPending}
          startError={start.error instanceof Error ? start.error.message : null}
          onStart={() => start.mutate('homepage')}
          auditHref={auditPath(projectId)}
          severity={severity}
        />
      )}
    </Section>
  );
}
