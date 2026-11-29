import { AlertCircle, CheckCircle2, Circle, Loader2, Play, RefreshCw } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
import { Skeleton } from '@/src/components/ui/skeleton';
import { ErrorState } from '@/src/components/shared/States';
import type { AnalysisRun, AnalysisRunsSummary } from '@/src/lib/api/analysisApi';
import { formatDateTime } from '@/src/lib/utils';
import { analysisView, STAGE_LABELS, stageItems } from './stages';
import { useAnalysisRuns, useStartAnalysis } from './useAnalysisRuns';

function StageList({ run }: { run: AnalysisRun }) {
  return (
    <ol className="space-y-2" aria-label="Analysis progress">
      {stageItems(run).map((item) => (
        <li key={item.stage} data-state={item.state} aria-current={item.state === 'current' ? 'step' : undefined}
          className="flex items-center gap-2.5 text-[13px]">
          {item.state === 'done' && <CheckCircle2 className="h-4 w-4 text-[var(--success)]" aria-hidden="true" />}
          {item.state === 'current' && <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" aria-hidden="true" />}
          {item.state === 'pending' && <Circle className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />}
          <span className={item.state === 'current' ? 'font-medium text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}>
            {item.label}
          </span>
          <span className="sr-only">({item.state === 'done' ? 'done' : item.state === 'current' ? 'in progress' : 'not started'})</span>
        </li>
      ))}
    </ol>
  );
}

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

export type AnalysisPanelViewProps = {
  summary: AnalysisRunsSummary;
  canStart: boolean;
  starting: boolean;
  startError: string | null;
  onStart: () => void;
};

/** Renders one primary state from persisted run data. Exported for tests. */
export function AnalysisPanelView({ summary, canStart, starting, startError, onStart }: AnalysisPanelViewProps) {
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
          </div>
          <p className="text-[12px] text-[var(--text-muted)]">Homepage only. A detailed findings view is not available yet.</p>
          {canStart && (
            <Button size="sm" variant="outline" onClick={onStart} disabled={starting}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              {starting ? 'Starting...' : 'Run again'}
            </Button>
          )}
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
            onStart={() => start.mutate()}
          />
        )}
      </CardContent>
    </Card>
  );
}
