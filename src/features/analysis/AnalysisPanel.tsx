import { AlertCircle, CheckCircle2, Circle, Loader2, Play, RefreshCw } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Button } from '@/src/components/ui/button';
import { Skeleton } from '@/src/components/ui/skeleton';
import { ErrorState } from '@/src/components/shared/States';
import type { AnalysisRun } from '@/src/lib/api/analysisApi';
import { formatDateTime } from '@/src/lib/utils';
import { STAGE_LABELS, stageItems } from './stages';
import { useAnalysisRuns, useStartAnalysis } from './useAnalysisRuns';

function ActiveRun({ run }: { run: AnalysisRun }) {
  return (
    <div className="space-y-3">
      <ol className="space-y-2" aria-label="Analysis progress">
        {stageItems(run.stage).map((item) => (
          <li key={item.stage} aria-current={item.state === 'current' ? 'step' : undefined}
            className="flex items-center gap-2.5 text-[13px]">
            {item.state === 'done' && <CheckCircle2 className="h-4 w-4 text-[var(--success)]" aria-hidden="true" />}
            {item.state === 'current' && <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" aria-hidden="true" />}
            {item.state === 'pending' && <Circle className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />}
            <span className={item.state === 'current' ? 'font-medium text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}>
              {item.label}
            </span>
            {item.state === 'done' && <span className="sr-only">(done)</span>}
          </li>
        ))}
      </ol>
      <p className="text-[12px] text-[var(--text-muted)]">
        Started {formatDateTime(run.startedAt ?? run.createdAt)}. Progress is saved, so you can leave this page.
      </p>
    </div>
  );
}

function FailedRun({ run, onRetry, retrying, canStart }: {
  run: AnalysisRun; onRetry: () => void; retrying: boolean; canStart: boolean;
}) {
  return (
    <div role="alert" className="space-y-3 rounded-[8px] border border-[var(--critical)]/30 bg-[var(--critical-soft)] p-3.5">
      <div className="flex items-start gap-2.5 text-[13px]">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--critical)]" aria-hidden="true" />
        <div>
          <p className="font-medium text-[var(--text-primary)]">{STAGE_LABELS.failed}</p>
          <p className="text-[var(--text-secondary)]">{run.errorMessage ?? 'The analysis did not finish.'}</p>
          <p className="mt-1 font-mono text-[11px] text-[var(--text-muted)]">
            {run.errorCode} · {formatDateTime(run.finishedAt)}
          </p>
        </div>
      </div>
      {canStart && (
        <Button size="sm" variant="outline" onClick={onRetry} disabled={retrying}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          {retrying ? 'Starting...' : 'Retry analysis'}
        </Button>
      )}
    </div>
  );
}

function LatestResult({ run }: { run: AnalysisRun }) {
  return (
    <div className="rounded-[8px] border border-[var(--border)] p-3.5">
      <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--text-primary)]">
        <CheckCircle2 className="h-4 w-4 text-[var(--success)]" aria-hidden="true" />
        Latest completed analysis
      </div>
      <dl className="mt-2 grid gap-2 text-[13px] sm:grid-cols-3">
        <div>
          <dt className="text-[12px] text-[var(--text-muted)]">Completed</dt>
          <dd className="text-[var(--text-secondary)]">{formatDateTime(run.finishedAt)}</dd>
        </div>
        <div>
          <dt className="text-[12px] text-[var(--text-muted)]">Pages analysed</dt>
          <dd className="tabular-nums text-[var(--text-secondary)]">{run.pagesDone}</dd>
        </div>
        <div>
          <dt className="text-[12px] text-[var(--text-muted)]">Findings recorded</dt>
          <dd className="tabular-nums text-[var(--text-secondary)]">{run.findingsCount}</dd>
        </div>
      </dl>
      <p className="mt-2 text-[12px] text-[var(--text-muted)]">
        Homepage only. A detailed findings view is not available yet.
      </p>
    </div>
  );
}

export function AnalysisPanel({ projectId, canStart }: { projectId: string; canStart: boolean }) {
  const runs = useAnalysisRuns(projectId);
  const start = useStartAnalysis(projectId);
  const summary = runs.data;
  const startError = start.error instanceof Error ? start.error.message : null;
  const showStart = canStart && summary && !summary.active;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Website analysis</CardTitle>
            <CardDescription className="mt-1">
              Fetches your verified homepage through Firecrawl and checks it with fixed rules. Runs in the
              background and is saved.
            </CardDescription>
          </div>
          {showStart && !summary.latestFailed && (
            <Button size="sm" onClick={() => start.mutate()} disabled={start.isPending}>
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              {start.isPending ? 'Starting...' : summary.latestSucceeded ? 'Run again' : 'Start analysis'}
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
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
        ) : !summary ? null : (
          <>
            {startError && <p role="alert" className="text-[13px] text-[var(--critical)]">{startError}</p>}
            {summary.active && <ActiveRun run={summary.active} />}
            {summary.latestFailed && (
              <FailedRun run={summary.latestFailed} onRetry={() => start.mutate()} retrying={start.isPending} canStart={canStart} />
            )}
            {summary.latestSucceeded && <LatestResult run={summary.latestSucceeded} />}
            {!summary.active && !summary.latestFailed && !summary.latestSucceeded && (
              <p className="text-[13px] text-[var(--text-secondary)]">
                No analysis has run for this website yet.
                {!canStart && ' Ask an owner, admin or editor to start one.'}
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
