import { Link } from 'react-router-dom';
import { AlertCircle, History, Play, RefreshCw } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import type { AnalysisRun, AnalysisRunsSummary } from '@/src/lib/api/analysisApi';
import { formatDateTime } from '@/src/lib/utils';
import { StageList } from '@/src/features/analysis/StageList';
import { STAGE_LABELS } from '@/src/features/analysis/stages';
import { runReference, SCOPE_LABELS } from '../model';

type Props = {
  domain: string;
  summary: AnalysisRunsSummary;
  viewedRun: AnalysisRun | null;
  isHistorical: boolean;
  latestHref: string;
  /** Analysis History, where another run can be chosen. */
  historyHref: string;
  canStart: boolean;
  starting: boolean;
  startError: string | null;
  onStart: () => void;
  /** Full-site analysis; present only where it is enabled for this build (siteAnalysisFlag). */
  onStartSite?: () => void;
};

function statusText(summary: AnalysisRunsSummary): string {
  if (summary.active) return `New analysis in progress: ${STAGE_LABELS[summary.active.stage]}`;
  if (summary.latestFailed) return 'Latest analysis failed';
  if (summary.latestSucceeded) return 'Up to date with the latest successful analysis';
  return 'Not analysed yet';
}

export function AuditHeader(props: Props) {
  const { summary, viewedRun } = props;
  const latest = summary.latestSucceeded;
  const actionLabel = latest ? 'Run again' : 'Run analysis';

  return (
    <div className="space-y-4 border-b border-[var(--border)] pb-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="font-display text-[24px] font-semibold leading-8 tracking-tight text-[var(--text-primary)]">Website Audit</h1>
          <p className="mt-1 text-[14px] leading-5 text-[var(--text-secondary)]">
            Technical and on-page checks of your verified website, from persisted analysis results.
          </p>
          <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[12px]">
            <div className="flex gap-1.5"><dt className="text-[var(--text-secondary)]">Domain</dt><dd className="font-mono text-[var(--text-primary)]">{props.domain}</dd></div>
            <div className="flex gap-1.5"><dt className="text-[var(--text-secondary)]">Scope</dt><dd className="text-[var(--text-primary)]">{SCOPE_LABELS[viewedRun?.scope ?? 'homepage']}{(viewedRun?.scope ?? 'homepage') === 'homepage' && ' (other pages are not crawled yet)'}</dd></div>
            <div className="flex gap-1.5"><dt className="text-[var(--text-secondary)]">Latest successful analysis</dt><dd className="text-[var(--text-primary)]">{latest ? formatDateTime(latest.finishedAt) : 'None'}</dd></div>
            {viewedRun && (
              <div className="flex gap-1.5">
                <dt className="text-[var(--text-secondary)]">Viewing run</dt>
                <dd className="text-[var(--text-primary)]">
                  <span className="font-mono">{runReference(viewedRun.id)}</span>{' · '}
                  <Link to={props.historyHref} className="font-medium text-[var(--accent)] hover:underline">Change<span className="sr-only"> the analysis being viewed</span></Link>
                </dd>
              </div>
            )}
            <div className="flex gap-1.5"><dt className="text-[var(--text-secondary)]">Status</dt><dd className="text-[var(--text-primary)]" role="status">{statusText(summary)}</dd></div>
          </dl>
        </div>
        {props.canStart && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={latest ? 'outline' : 'default'} onClick={props.onStart}
              disabled={props.starting || Boolean(summary.active)}
              title={summary.active ? 'An analysis is already running for this website' : undefined}>
              {latest ? <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> : <Play className="h-3.5 w-3.5" aria-hidden="true" />}
              {props.starting ? 'Starting...' : actionLabel}
            </Button>
            {props.onStartSite && (
              <Button size="sm" variant="outline" onClick={props.onStartSite} disabled={props.starting || Boolean(summary.active)}
                title={summary.active ? 'An analysis is already running for this website' : undefined}>
                <Play className="h-3.5 w-3.5" aria-hidden="true" />Analyse full site
              </Button>
            )}
          </div>
        )}
      </div>

      {props.startError && <p role="alert" className="text-[13px] text-[var(--critical)]">{props.startError}</p>}

      {summary.active && (
        <div className="space-y-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5">
          <p className="text-[13px] font-medium text-[var(--text-primary)]">
            A new analysis is running. {latest ? 'The results below are from the previous successful analysis and update when it finishes.' : 'Results appear when it finishes.'}
          </p>
          <StageList run={summary.active} compact />
        </div>
      )}

      {summary.latestFailed && (
        <div role="alert" className="flex flex-col gap-2 rounded-[8px] border border-[var(--critical)]/30 bg-[var(--critical-soft)] p-3.5 text-[13px] sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--critical)]" aria-hidden="true" />
            <div>
              <p className="font-medium text-[var(--text-primary)]">The latest analysis failed</p>
              <p className="text-[var(--text-secondary)]">{summary.latestFailed.errorMessage ?? 'The analysis did not finish.'}</p>
              <p className="mt-0.5 font-mono text-[11px] text-[var(--text-secondary)]">{summary.latestFailed.errorCode} · {formatDateTime(summary.latestFailed.finishedAt)}</p>
              {latest && <p className="mt-1 text-[var(--text-secondary)]">Previous successful results are still shown below.</p>}
            </div>
          </div>
          {props.canStart && (
            <Button size="sm" variant="outline" onClick={props.onStart} disabled={props.starting}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry analysis
            </Button>
          )}
        </div>
      )}

      {props.isHistorical && viewedRun && (
        <div className="flex flex-col gap-2 rounded-[8px] border border-[var(--accent)]/30 bg-[var(--accent-soft)] p-3 text-[13px] sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-center gap-2 text-[var(--text-primary)]">
            <History className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
            Viewing a historical analysis {runReference(viewedRun.id)} from {formatDateTime(viewedRun.finishedAt ?? viewedRun.createdAt)}.
          </p>
          <Button asChild size="sm" variant="outline"><Link to={props.latestHref}>Return to latest</Link></Button>
        </div>
      )}
    </div>
  );
}
