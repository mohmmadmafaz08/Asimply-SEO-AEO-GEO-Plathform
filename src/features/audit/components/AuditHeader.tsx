import { Link } from 'react-router-dom';
import { Play, RefreshCw } from 'lucide-react';
import { PageHeader } from '@/src/components/layout/PageHeader';
import { MetaList } from '@/src/components/shared/MetaList';
import { Notice } from '@/src/components/shared/Notice';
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
  const scope = viewedRun?.scope ?? 'homepage';
  const blocked = props.starting || Boolean(summary.active);
  const blockedReason = summary.active ? 'An analysis is already running for this website' : undefined;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Website Audit"
        description="Technical and on-page checks of your verified website, from persisted analysis results."
        meta={<MetaList items={[
          { label: 'Domain', value: props.domain, mono: true },
          { label: 'Scope', value: `${SCOPE_LABELS[scope]}${scope === 'homepage' ? ' (other pages are not crawled yet)' : ''}` },
          { label: 'Latest successful analysis', value: latest ? formatDateTime(latest.finishedAt) : 'None' },
          ...(viewedRun ? [{
            label: 'Viewing run',
            value: (
              <>
                <span className="font-mono font-normal">{runReference(viewedRun.id)}</span>{' · '}
                <Link to={props.historyHref} className="text-accent hover:underline">Change<span className="sr-only"> the analysis being viewed</span></Link>
              </>
            ),
          }] : []),
          { label: 'Status', value: <span role="status">{statusText(summary)}</span> },
        ]} />}
        actions={props.canStart && (
          <>
            <Button variant={latest ? 'outline' : 'default'} onClick={props.onStart} disabled={blocked} title={blockedReason}>
              {latest ? <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> : <Play className="h-3.5 w-3.5" aria-hidden="true" />}
              {props.starting ? 'Starting...' : latest ? 'Run again' : 'Run analysis'}
            </Button>
            {props.onStartSite && (
              <Button variant="outline" onClick={props.onStartSite} disabled={blocked} title={blockedReason}>
                <Play className="h-3.5 w-3.5" aria-hidden="true" />Analyse full site
              </Button>
            )}
          </>
        )}
      />

      {props.startError && <p role="alert" className="text-sm text-critical">{props.startError}</p>}

      {summary.active && (
        <div className="space-y-2 rounded-lg bg-subtle px-4 py-3">
          <p className="text-sm font-medium text-primary">
            A new analysis is running. {latest ? 'The results below are from the previous successful analysis and update when it finishes.' : 'Results appear when it finishes.'}
          </p>
          <StageList run={summary.active} />
        </div>
      )}

      {summary.latestFailed && (
        <Notice tone="critical" role="alert" title="The latest analysis failed"
          action={props.canStart && (
            <Button variant="outline" onClick={props.onStart} disabled={props.starting}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry analysis
            </Button>
          )}>
          <p>
            {summary.latestFailed.errorMessage ?? 'The analysis did not finish.'}
            {latest && ' Previous successful results are still shown below.'}
          </p>
          <p className="mt-0.5 text-xs"><span className="font-mono">{summary.latestFailed.errorCode}</span> · {formatDateTime(summary.latestFailed.finishedAt)}</p>
        </Notice>
      )}

      {props.isHistorical && viewedRun && (
        <Notice tone="info" action={<Button asChild variant="outline"><Link to={props.latestHref}>Return to latest</Link></Button>}>
          <p className="text-primary">
            Viewing a historical analysis {runReference(viewedRun.id)} from {formatDateTime(viewedRun.finishedAt ?? viewedRun.createdAt)}.
          </p>
        </Notice>
      )}
    </div>
  );
}