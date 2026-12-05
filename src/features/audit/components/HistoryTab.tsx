import { Link } from 'react-router-dom';
import { Button } from '@/src/components/ui/button';
import { Skeleton } from '@/src/components/ui/skeleton';
import { ErrorState } from '@/src/components/shared/States';
import { StatusBadge } from '@/src/components/shared/Badges';
import type { AuditHistoryItem } from '@/src/lib/api/auditSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { STAGE_LABELS } from '@/src/features/analysis/stages';
import { formatDuration, runDurationMs, runReference, SCOPE_LABELS } from '../model';
import { errorMessage, useRunHistory } from '../useAudit';
import { SKIP_REASONS } from '../overviewModel';
import { comparePath } from '../compareParams';
import { previousOf } from '../comparePair';

type Props = {
  projectId: string;
  viewedRunId: string | null;
  latestSucceededId: string | null;
  runHref: (runId: string) => string;
};

const duration = (run: AuditHistoryItem) => formatDuration(runDurationMs({ startedAt: run.started_at, finishedAt: run.finished_at }));

function RunStatus({ run }: { run: AuditHistoryItem }) {
  if (run.status === 'running' || run.status === 'queued') {
    return <span className="text-[12px] text-[var(--text-secondary)]">{STAGE_LABELS[run.stage as keyof typeof STAGE_LABELS] ?? 'In progress'}</span>;
  }
  return <StatusBadge status={run.status === 'succeeded' ? 'completed' : 'failed'} />;
}

function RunAction({ run, viewed, href }: { run: AuditHistoryItem; viewed: boolean; href: string }) {
  if (run.status !== 'succeeded') {
    return <span className="text-[12px] text-[var(--text-secondary)]">{run.status === 'failed' ? 'No results' : 'In progress'}</span>;
  }
  if (viewed) return <span className="text-[12px] font-medium text-[var(--accent)]">Viewing</span>;
  return <Button asChild size="sm" variant="outline"><Link to={href}>View results<span className="sr-only"> of {runReference(run.id)}</span></Link></Button>;
}

const plural = (count: number, one: string, many: string) => `${count.toLocaleString('en')} ${count === 1 ? one : many}`;
const SECONDARY = 'block text-[11px] text-[var(--text-secondary)]';

/** Website issues and analysis limitations apart (site runs record both in their summary). */
function Findings({ run }: { run: AuditHistoryItem }) {
  if (run.status !== 'succeeded') return <>—</>;
  if (!run.summary) return <span className="tabular-nums">{run.findings_count}</span>;
  return (
    <span className="tabular-nums">
      {plural(run.summary.findings_total, 'website issue', 'website issues')}
      <span className={SECONDARY}>{plural(run.summary.limitations_total, 'limitation', 'limitations')}</span>
    </span>
  );
}

/** Skipped pages with their reasons, when the run's summary recorded them (older summaries did not). */
function Skipped({ summary }: { summary: NonNullable<AuditHistoryItem['summary']> }) {
  if (summary.pages_skipped === undefined || summary.pages_skipped === 0) return null;
  const reasons = Object.entries(summary.skipped_by_reason ?? {}).filter(([, count]) => count > 0)
    .map(([reason, count]) => `${SKIP_REASONS[reason] ?? reason}: ${count.toLocaleString('en')}`);
  return (
    <span className={SECONDARY}>
      {summary.pages_skipped.toLocaleString('en')} skipped
      {reasons.length > 0 && <span className="block">{reasons.join(' · ')}</span>}
    </span>
  );
}

/** Pages fetched, not fetched and skipped (site runs), and whether the crawl stopped early. */
function Pages({ run }: { run: AuditHistoryItem }) {
  if (run.status !== 'succeeded') return <>—</>;
  return (
    <span className="tabular-nums">
      {run.summary ? `${run.summary.pages_fetched.toLocaleString('en')} fetched` : run.pages_done}
      {run.summary && run.summary.pages_failed > 0 && <span className={SECONDARY}>{run.summary.pages_failed.toLocaleString('en')} not fetched</span>}
      {run.summary && <Skipped summary={run.summary} />}
      {run.partial && <span className={SECONDARY}>Partial crawl</span>}
    </span>
  );
}

/**
 * Compares a finished run with the previous finished run of its scope. When that run is not on a loaded history page
 * but more pages exist, the link names only the current run and the comparison page finds its baseline.
 */
function CompareAction({ projectId, run, runs, hasMore }: { projectId: string; run: AuditHistoryItem; runs: AuditHistoryItem[]; hasMore: boolean }) {
  if (run.status !== 'succeeded') return null;
  const previous = previousOf(run, runs);
  if (!previous && !hasMore) return null;
  return (
    <Button asChild size="sm" variant="ghost">
      <Link to={comparePath(projectId, { baseId: previous?.id ?? null, currentId: run.id })}>
        Compare with previous<span className="sr-only">: {previous ? `${runReference(previous.id)} to ` : ''}{runReference(run.id)}</span>
      </Link>
    </Button>
  );
}

export function HistoryTab({ projectId, viewedRunId, latestSucceededId, runHref }: Props) {
  const history = useRunHistory(projectId);

  if (history.isPending) {
    return <div className="space-y-2" role="status" aria-label="Loading analysis history"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>;
  }
  if (history.isError) {
    return <ErrorState message={errorMessage(history.error, 'Could not load analysis history.')} onRetry={() => void history.refetch()} />;
  }
  const runs = history.data.pages.flatMap((page) => page.items);
  if (runs.length === 0) return <p className="text-[13px] text-[var(--text-secondary)]">No analysis has run for this website yet.</p>;
  const latestBadge = <span className="ml-2 rounded-[4px] border border-[var(--border)] px-1 text-[10px] text-[var(--text-secondary)]">Latest</span>;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[12px] text-[var(--text-secondary)]">Website issues and analysis limitations are counted separately.</p>
        <Button asChild size="sm" variant="outline"><Link to={comparePath(projectId)}>Compare analyses</Link></Button>
      </div>
      <div className="relative hidden overflow-x-auto rounded-[8px] border border-[var(--border)] xl:block">
        <table className="w-full min-w-[960px] text-left text-[13px]">
          <caption className="sr-only">Analysis runs, newest first</caption>
          <thead className="bg-[var(--surface-subtle)] text-[12px] text-[var(--text-secondary)]">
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
                  {run.id === latestSucceededId && latestBadge}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-[var(--text-secondary)]">{SCOPE_LABELS[run.scope]}</td>
                <td className="px-3 py-2.5">
                  <RunStatus run={run} />
                  {run.status === 'failed' && run.error_code && <div className="font-mono text-[10px] text-[var(--text-secondary)]">{run.error_code}</div>}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-[12px] text-[var(--text-secondary)]">{formatDateTime(run.created_at)}</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-[12px] text-[var(--text-secondary)]">{formatDateTime(run.started_at)}</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-[12px] text-[var(--text-secondary)]">{formatDateTime(run.finished_at)}</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{duration(run)}</td>
                <td className="px-3 py-2.5 text-right"><Pages run={run} /></td>
                <td className="px-3 py-2.5 text-right"><Findings run={run} /></td>
                <td className="px-3 py-2.5 text-right">
                  <div className="flex items-center justify-end gap-1">
                    <CompareAction projectId={projectId} run={run} runs={runs} hasMore={Boolean(history.hasNextPage)} />
                    <RunAction run={run} viewed={run.id === viewedRunId} href={runHref(run.id)} />
                  </div>
                </td>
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
                {run.id === latestSucceededId && latestBadge}
                <RunStatus run={run} />
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <CompareAction projectId={projectId} run={run} runs={runs} hasMore={Boolean(history.hasNextPage)} />
                <RunAction run={run} viewed={run.id === viewedRunId} href={runHref(run.id)} />
              </div>
            </div>
            {run.status === 'failed' && run.error_code && <div className="font-mono text-[10px] text-[var(--text-secondary)]">{run.error_code}</div>}
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 sm:grid-cols-3">
              <div><dt className="text-[var(--text-secondary)]">Requested</dt><dd className="text-[var(--text-primary)]">{formatDateTime(run.created_at)}</dd></div>
              <div><dt className="text-[var(--text-secondary)]">Completed</dt><dd className="text-[var(--text-primary)]">{formatDateTime(run.finished_at)}</dd></div>
              <div><dt className="text-[var(--text-secondary)]">Duration</dt><dd className="tabular-nums text-[var(--text-primary)]">{duration(run)}</dd></div>
              <div><dt className="text-[var(--text-secondary)]">Scope</dt><dd className="text-[var(--text-primary)]">{SCOPE_LABELS[run.scope]}</dd></div>
              <div><dt className="text-[var(--text-secondary)]">Pages</dt><dd className="text-[var(--text-primary)]"><Pages run={run} /></dd></div>
              <div><dt className="text-[var(--text-secondary)]">Findings</dt><dd className="text-[var(--text-primary)]"><Findings run={run} /></dd></div>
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
