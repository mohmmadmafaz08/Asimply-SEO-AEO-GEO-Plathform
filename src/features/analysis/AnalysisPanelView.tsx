import { Link } from 'react-router-dom';
import { Play, RefreshCw } from 'lucide-react';
import { StatusText } from '@/src/components/shared/Dot';
import { Metric, MetricStrip } from '@/src/components/shared/Metrics';
import { Notice } from '@/src/components/shared/Notice';
import { Button } from '@/src/components/ui/button';
import type { AnalysisRun, AnalysisRunsSummary } from '@/src/lib/api/analysisApi';
import { formatDateTime } from '@/src/lib/utils';
import { SEVERITIES, SEVERITY_LABELS, type SeverityCounts } from '@/src/features/audit/model';
import { severitySwatchClass } from '@/src/features/audit/components/primitives';
import { analysisView, STAGE_LABELS } from './stages';
import { StageList } from './StageList';

function RunFacts({ run }: { run: AnalysisRun }) {
  const none = run.findingsCount === 0;
  return (
    <MetricStrip columns={3}>
      <Metric label="Pages analysed" value={run.pagesDone} testId="pages-analysed"
        detail={run.scope === 'homepage' ? 'Homepage only. Other pages are not crawled yet.' : 'Full-site analysis'} />
      <Metric label="Issues detected" testId="issues-detected" unavailable={none}
        value={none ? `None detected by the ${run.scope === 'homepage' ? 'homepage' : 'site'} checks` : run.findingsCount} />
      <Metric label="Last analysed" unavailable={!run.finishedAt} className="max-sm:col-span-2"
        value={<time dateTime={run.finishedAt ?? undefined} className="text-base font-medium tracking-normal">{formatDateTime(run.finishedAt)}</time>} />
    </MetricStrip>
  );
}

function PreviousSuccess({ run }: { run: AnalysisRun }) {
  return (
    <section aria-label="Latest successful analysis" className="space-y-2">
      <h3 className="text-sm font-medium text-primary">Latest successful analysis</h3>
      <RunFacts run={run} />
    </section>
  );
}

function SeveritySummary({ counts }: { counts: SeverityCounts | null | undefined }) {
  if (counts === undefined) return null;
  if (counts === null) return <p className="text-xs text-muted" role="status">Loading severity summary…</p>;
  if (counts.total === 0) return null;
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm" aria-label="Issues by severity">
      {SEVERITIES.map((severity) => (
        <li key={severity} className="flex items-center gap-1.5 text-secondary">
          <span aria-hidden="true" className={`h-2 w-2 rounded-full ${severitySwatchClass(severity)}`} />
          {SEVERITY_LABELS[severity]} <span className="font-medium tabular-nums text-primary">{counts[severity]}</span>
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
export function AnalysisPanelView({ summary, canStart, starting, startError, onStart, auditHref, severity }: AnalysisPanelViewProps) {
  const view = analysisView(summary);
  return (
    <div className="space-y-4">
      {startError && <p role="alert" className="text-sm text-critical">{startError}</p>}

      {view.kind === 'empty' && (
        <div className="flex flex-col items-start gap-3">
          <p className="text-sm text-secondary">
            No analysis has run for this website yet.
            {!canStart && ' Ask an owner, admin or editor to start one.'}
          </p>
          {canStart && (
            <Button onClick={onStart} loading={starting}>
              {!starting && <Play className="h-3.5 w-3.5" aria-hidden="true" />}
              {starting ? 'Starting...' : 'Start analysis'}
            </Button>
          )}
        </div>
      )}

      {view.kind === 'active' && (
        <>
          <div className="space-y-2 rounded-lg bg-subtle px-4 py-3">
            <StageList run={view.run} />
            <p className="text-xs text-muted">
              Started {formatDateTime(view.run.startedAt ?? view.run.createdAt)}. Progress is saved, so you can leave this page.
            </p>
          </div>
          {view.previousSuccess && <PreviousSuccess run={view.previousSuccess} />}
          {view.previousSuccess && <Button asChild variant="outline"><Link to={auditHref}>View Website Audit</Link></Button>}
        </>
      )}

      {view.kind === 'succeeded' && (
        <section aria-label="Analysis result" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <p role="status"><StatusText tone="success" className="text-sm">Analysis completed successfully</StatusText></p>
            <div className="flex flex-wrap gap-2">
              {canStart && (
                <Button variant="outline" onClick={onStart} loading={starting}>
                  {!starting && <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
                  {starting ? 'Starting...' : 'Run again'}
                </Button>
              )}
              <Button asChild><Link to={auditHref}>View Website Audit</Link></Button>
            </div>
          </div>
          <RunFacts run={view.run} />
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
            <SeveritySummary counts={severity} />
            <StageList run={view.run} />
          </div>
        </section>
      )}

      {view.kind === 'failed' && (
        <>
          <Notice tone="critical" role="alert" title={STAGE_LABELS.failed}
            action={canStart && (
              <Button variant="outline" onClick={onStart} loading={starting}>
                {!starting && <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
                {starting ? 'Starting...' : 'Retry analysis'}
              </Button>
            )}>
            <p>{view.run.errorMessage ?? 'The analysis did not finish.'}</p>
            <p className="mt-1 font-mono text-2xs text-muted">{view.run.errorCode} · {formatDateTime(view.run.finishedAt)}</p>
          </Notice>
          {view.previousSuccess && <PreviousSuccess run={view.previousSuccess} />}
        </>
      )}
    </div>
  );
}
