import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Play, RefreshCw } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
import { Skeleton } from '@/src/components/ui/skeleton';
import { ErrorState } from '@/src/components/shared/States';
import type { AnalysisRun, AnalysisRunsSummary } from '@/src/lib/api/analysisApi';
import { formatDateTime } from '@/src/lib/utils';
import { SEVERITIES, SEVERITY_LABELS, type SeverityCounts, severityCountsFrom } from '@/src/features/audit/model';
import { auditPath } from '@/src/features/audit/auditParams';
import { useAuditOverview } from '@/src/features/audit/useAudit';
import { analysisView, STAGE_LABELS } from './stages';
import { StageList } from './StageList';
import { useAnalysisRuns, useStartAnalysis } from './useAnalysisRuns';

function issuesText(count: number): string {
  return count === 0 ? 'None detected by the homepage checks' : String(count);
}

function RunFacts({ run }: { run: AnalysisRun }) {
  return (
    <dl className="grid gap-3 text-[13px] sm:grid-cols-3">
      <div>
        <dt className="text-[12px] text-[var(--text-muted)]">Pages analysed</dt>
        <dd className="tabular-nums text-[var(--text-primary)]" data-testid="pages-analysed">{run.pagesDone}</dd>
      </div>
      <div>
        <dt className="text-[12px] text-[var(--text-muted)]">Issues detected</dt>
        <dd className="tabular-nums text-[var(--text-primary)]" data-testid="issues-detected">{issuesText(run.findingsCount)}</dd>
      </div>
      <div>
        <dt className="text-[12px] text-[var(--text-muted)]">Last analysed</dt>
        <dd className="text-[var(--text-primary)]">
          <time dateTime={run.finishedAt ?? undefined}>{formatDateTime(run.finishedAt)}</time>
        </dd>
      </div>
    </dl>
  );
}

function PreviousSuccess({ run }: { run: AnalysisRun }) {
  return (
    <section aria-label="Latest successful analysis" className="space-y-2 border-t border-[var(--border)] pt-4">
      <h3 className="text-[13px] font-medium text-[var(--text-primary)]">Latest successful analysis</h3>
      <RunFacts run={run} />
    </section>
  );
}

function SeveritySummary({ counts }: { counts: SeverityCounts | null | undefined }) {
  if (counts === undefined) return null;
  if (counts === null) return <p className="text-[12px] text-[var(--text-muted)]" role="status">Loading severity summary…</p>;
  if (counts.total === 0) return null;
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[12px]" aria-label="Issues by severity">
      {SEVERITIES.map((severity) => (
        <li key={severity} className="text-[var(--text-secondary)]">
          {SEVERITY_LABELS[severity]} <span className="font-medium tabular-nums text-[var(--text-primary)]">{counts[severity]}</span>
        </li>
      ))}
    </ul>
  );
}

export type AnalysisPanelViewProps = {
  summary: AnalysisRunsSummary;
  canStart: boolean;
  starting: boolean;
  startError: string | null;
  onStart: () => void;
  /** Link to the Website Audit for the latest result. */
  auditHref: string;
  /** Severity counts of the latest successful run; null while loading, undefined if unavailable. */
  severity: SeverityCounts | null | undefined;
};

/** Renders one primary state from persisted run data. Exported for tests. */
export function AnalysisPanelView({
  summary, canStart, starting, startError, onStart, auditHref, severity,
}: AnalysisPanelViewProps) {
  const view = analysisView(summary);
  return (
    <div className="space-y-4">
      {startError && <p role="alert" className="text-[13px] text-[var(--critical)]">{startError}</p>}

      {view.kind === 'empty' && (
        <div className="flex flex-col items-start gap-3">
          <p className="text-[13px] text-[var(--text-secondary)]">
            No analysis has run for this website yet.
            {!canStart && ' Ask an owner, admin or editor to start one.'}
          </p>
          {canStart && (
            <Button size="sm" onClick={onStart} disabled={starting}>
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              {starting ? 'Starting...' : 'Start analysis'}
            </Button>
          )}
        </div>
      )}

      {view.kind === 'active' && (
        <>
          <StageList run={view.run} />
          <p className="text-[12px] text-[var(--text-muted)]">
            Started {formatDateTime(view.run.startedAt ?? view.run.createdAt)}. Progress is saved, so you can leave this page.
          </p>
          {view.previousSuccess && <PreviousSuccess run={view.previousSuccess} />}
          {view.previousSuccess && (
            <Button asChild size="sm" variant="outline"><Link to={auditHref}>View Website Audit</Link></Button>
          )}
        </>
      )}

      {view.kind === 'succeeded' && (
        <section aria-label="Analysis result" className="space-y-4">
          <StageList run={view.run} />
          <div role="status" className="space-y-3 rounded-[8px] border border-[var(--success)]/30 bg-[var(--success-soft)] p-3.5">
            <p className="flex items-center gap-2 text-[13px] font-medium text-[var(--success)]">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Analysis completed successfully
            </p>
            <RunFacts run={view.run} />
            <SeveritySummary counts={severity} />
          </div>
          <p className="text-[12px] text-[var(--text-muted)]">Homepage only. Other pages are not crawled yet.</p>
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm"><Link to={auditHref}>View Website Audit</Link></Button>
            {canStart && (
              <Button size="sm" variant="outline" onClick={onStart} disabled={starting}>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                {starting ? 'Starting...' : 'Run again'}
              </Button>
            )}
          </div>
        </section>
      )}

      {view.kind === 'failed' && (
        <>
          <div role="alert" className="space-y-3 rounded-[8px] border border-[var(--critical)]/30 bg-[var(--critical-soft)] p-3.5">
            <div className="flex items-start gap-2.5 text-[13px]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--critical)]" aria-hidden="true" />
              <div>
                <p className="font-medium text-[var(--text-primary)]">{STAGE_LABELS.failed}</p>
                <p className="text-[var(--text-secondary)]">{view.run.errorMessage ?? 'The analysis did not finish.'}</p>
                <p className="mt-1 font-mono text-[11px] text-[var(--text-muted)]">
                  {view.run.errorCode} · {formatDateTime(view.run.finishedAt)}
                </p>
              </div>
            </div>
            {canStart && (
              <Button size="sm" variant="outline" onClick={onStart} disabled={starting}>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                {starting ? 'Starting...' : 'Retry analysis'}
              </Button>
            )}
          </div>
          {view.previousSuccess && <PreviousSuccess run={view.previousSuccess} />}
        </>
      )}
    </div>
  );
}

export function AnalysisPanel({ projectId, canStart }: { projectId: string; canStart: boolean }) {
  const runs = useAnalysisRuns(projectId);
  const start = useStartAnalysis(projectId);
  // The server's counts of website findings (the cached overview the Website Audit also uses).
  const overview = useAuditOverview(projectId, runs.data?.latestSucceeded?.id ?? null);
  const severity = overview.isError || overview.data === null ? undefined
    : overview.data ? severityCountsFrom(overview.data.counts.by_severity) : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Website analysis</CardTitle>
        <CardDescription className="mt-1">
          Fetches your verified homepage through Firecrawl and checks it with fixed rules. Runs in the
          background and is saved.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {runs.isPending ? (
          <div className="space-y-2" role="status" aria-label="Loading analysis">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-16 w-full" />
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
      </CardContent>
    </Card>
  );
}
