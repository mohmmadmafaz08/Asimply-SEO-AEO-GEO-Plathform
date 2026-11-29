import { Link } from 'react-router-dom';
import { Button } from '@/src/components/ui/button';
import { Skeleton } from '@/src/components/ui/skeleton';
import { ErrorState } from '@/src/components/shared/States';
import { StatusBadge } from '@/src/components/shared/Badges';
import type { AnalysisRun } from '@/src/lib/api/analysisApi';
import { formatDateTime } from '@/src/lib/utils';
import { STAGE_LABELS } from '@/src/features/analysis/stages';
import { formatDuration, runDurationMs, runReference, SCOPE_LABELS } from '../model';
import { useRunHistory } from '../useAudit';

type Props = {
  projectId: string;
  viewedRunId: string | null;
  latestSucceededId: string | null;
  runHref: (runId: string) => string;
};

function RunStatus({ run }: { run: AnalysisRun }) {
  if (run.status === 'running' || run.status === 'queued') {
    return <span className="text-[12px] text-[var(--text-secondary)]">{STAGE_LABELS[run.stage]}</span>;
  }
  return <StatusBadge status={run.status === 'succeeded' ? 'completed' : 'failed'} />;
}

function RunAction({ run, viewed, href }: { run: AnalysisRun; viewed: boolean; href: string }) {
  if (run.status !== 'succeeded') {
    return <span className="text-[12px] text-[var(--text-muted)]">{run.status === 'failed' ? 'No results' : 'In progress'}</span>;
  }
  if (viewed) return <span className="text-[12px] font-medium text-[var(--accent)]">Viewing</span>;
  return <Button asChild size="sm" variant="outline"><Link to={href}>View results<span className="sr-only"> of {runReference(run.id)}</span></Link></Button>;
}

export function HistoryTab({ projectId, viewedRunId, latestSucceededId, runHref }: Props) {
  const history = useRunHistory(projectId);

  if (history.isPending) {
    return <div className="space-y-2" role="status" aria-label="Loading analysis history"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>;
  }
  if (history.isError) {
    return <ErrorState message={history.error instanceof Error ? history.error.message : 'Could not load analysis history.'} onRetry={() => void history.refetch()} />;
  }
  const runs = history.data.pages.flatMap((page) => page.runs);
  if (runs.length === 0) return <p className="text-[13px] text-[var(--text-secondary)]">No analysis has run for this website yet.</p>;

  return (
    <div className="space-y-3">
      <div className="relative hidden overflow-x-auto rounded-[8px] border border-[var(--border)] xl:block">
        <table className="w-full min-w-[860px] text-left text-[13px]">
          <caption className="sr-only">Analysis runs, newest first</caption>
          <thead className="bg-[var(--surface-subtle)] text-[12px] text-[var(--text-muted)]">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Run</th>
              <th scope="col" className="px-3 py-2 font-medium">Scope</th>
              <th scope="col" className="px-3 py-2 font-medium">Status</th>
              <th scope="col" className="px-3 py-2 font-medium">Requested</th>
              <th scope="col" className="px-3 py-2 font-medium">Started</th>
              <th scope="col" className="px-3 py-2 font-medium">Completed</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Duration</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Pages</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Findings</th>
              <th scope="col" className="px-3 py-2"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {runs.map((run) => (
              <tr key={run.id} aria-current={run.id === viewedRunId ? 'true' : undefined}
                className={run.id === viewedRunId ? 'bg-[var(--accent-soft)]/40' : undefined}>
                <td className="whitespace-nowrap px-3 py-2.5">
                  <span className="font-mono text-[12px] text-[var(--text-primary)]">{runReference(run.id)}</span>
                  {run.id === latestSucceededId && <span className="ml-2 rounded-[4px] border border-[var(--border)] px-1 text-[10px] text-[var(--text-secondary)]">Latest</span>}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-[var(--text-secondary)]">{SCOPE_LABELS[run.scope]}</td>
                <td className="px-3 py-2.5">
                  <RunStatus run={run} />
                  {run.status === 'failed' && run.errorCode && <div className="font-mono text-[10px] text-[var(--text-muted)]">{run.errorCode}</div>}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-[12px] text-[var(--text-secondary)]">{formatDateTime(run.createdAt)}</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-[12px] text-[var(--text-secondary)]">{formatDateTime(run.startedAt)}</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-[12px] text-[var(--text-secondary)]">{formatDateTime(run.finishedAt)}</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{formatDuration(runDurationMs(run))}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{run.status === 'succeeded' ? run.pagesDone : '—'}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{run.status === 'succeeded' ? run.findingsCount : '—'}</td>
                <td className="px-3 py-2.5 text-right"><RunAction run={run} viewed={run.id === viewedRunId} href={runHref(run.id)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 xl:hidden" aria-label="Analysis runs, newest first">
        {runs.map((run) => (
          <li key={run.id} aria-current={run.id === viewedRunId ? 'true' : undefined}
            className={`space-y-2.5 rounded-[8px] border p-3 text-[12px] ${run.id === viewedRunId ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)]/40' : 'border-[var(--border)]'}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-mono text-[12px] text-[var(--text-primary)]">{runReference(run.id)}</span>
                {run.id === latestSucceededId && <span className="rounded-[4px] border border-[var(--border)] px-1 text-[10px] text-[var(--text-secondary)]">Latest</span>}
                <RunStatus run={run} />
              </div>
              <RunAction run={run} viewed={run.id === viewedRunId} href={runHref(run.id)} />
            </div>
            {run.status === 'failed' && run.errorCode && <div className="font-mono text-[10px] text-[var(--text-muted)]">{run.errorCode}</div>}
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 sm:grid-cols-3">
              <div><dt className="text-[var(--text-muted)]">Requested</dt><dd className="text-[var(--text-primary)]">{formatDateTime(run.createdAt)}</dd></div>
              <div><dt className="text-[var(--text-muted)]">Completed</dt><dd className="text-[var(--text-primary)]">{formatDateTime(run.finishedAt)}</dd></div>
              <div><dt className="text-[var(--text-muted)]">Duration</dt><dd className="tabular-nums text-[var(--text-primary)]">{formatDuration(runDurationMs(run))}</dd></div>
              <div><dt className="text-[var(--text-muted)]">Scope</dt><dd className="text-[var(--text-primary)]">{SCOPE_LABELS[run.scope]}</dd></div>
              <div><dt className="text-[var(--text-muted)]">Pages</dt><dd className="tabular-nums text-[var(--text-primary)]">{run.status === 'succeeded' ? run.pagesDone : '—'}</dd></div>
              <div><dt className="text-[var(--text-muted)]">Findings</dt><dd className="tabular-nums text-[var(--text-primary)]">{run.status === 'succeeded' ? run.findingsCount : '—'}</dd></div>
            </dl>
          </li>
        ))}
      </ul>
      {history.hasNextPage && (
        <Button size="sm" variant="outline" onClick={() => void history.fetchNextPage()} disabled={history.isFetchingNextPage}>
          {history.isFetchingNextPage ? 'Loading…' : 'Load older runs'}
        </Button>
      )}
    </div>
  );
}
