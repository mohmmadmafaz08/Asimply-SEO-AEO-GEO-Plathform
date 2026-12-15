import { Link } from 'react-router-dom';
import { Metric, MetricStrip } from '@/src/components/shared/Metrics';
import { Notice } from '@/src/components/shared/Notice';
import { Section } from '@/src/components/shared/Section';
import { EmptyState } from '@/src/components/shared/States';
import { StatusText } from '@/src/components/shared/Dot';
import { Button } from '@/src/components/ui/button';
import type { CompetitorReportData } from '@/src/lib/api/competitorSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { errorMessage } from '@/src/features/audit/useAudit';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { projectPath } from '@/src/features/workspace/sections';
import { PriorityPill } from '@/src/features/seo/components/primitives';
import { ChangeItem } from '../components/ChangeItem';
import { Suggestions } from '../components/Suggestions';
import { BASIS_LABELS, coverageText, decisionOf, GROUP_LABELS, isActive, RUN_LABELS, RUN_TONES, runText } from '../format';
import { useAnalyzeCompetitors, useCompetitorChanges, useCompetitorReport } from '../useCompetitors';
import type { CompetitorView } from '../view';

const MORE = 'text-sm font-medium text-accent hover:underline';

/** The latest analysis in words, with the choice to read websites again that were reused from a recent reading. */
export function RunStatus({ view }: { view: CompetitorView }) {
  const run = view.overview.runs[0];
  const analyze = useAnalyzeCompetitors(view.projectId);
  if (!run) return null;
  return (
    <Notice role="status" tone={run.status === 'failed' ? 'critical' : run.status === 'partial' ? 'warning' : 'neutral'}
      title={<StatusText tone={RUN_TONES[run.status]}>{RUN_LABELS[run.status]}</StatusText>}
      action={view.canEdit && !isActive(run) && run.sites_reused > 0 && (
        <Button size="sm" variant="outline" loading={analyze.isPending} onClick={() => analyze.mutate(true)}>Read all websites again</Button>
      )}>
      <p>{runText(run)} <span className="text-xs text-muted">{run.trigger === 'scheduled' ? 'Scheduled' : 'Requested'} {formatDateTime(run.created_at)}</span></p>
      {analyze.error && <p role="alert" className="text-critical">{errorMessage(analyze.error, 'Could not start the analysis.')}</p>}
    </Notice>
  );
}

function TopOpportunities({ view, data }: { view: CompetitorView; data: CompetitorReportData }) {
  const open = data.opportunities.filter((item) => decisionOf(item) === 'open');
  return (
    <Section title="What to do first" actions={open.length > 0 && <Link to={view.href('opportunities')} className={MORE}>All opportunities</Link>}>
      {open.length === 0 ? <p className="text-sm text-secondary">No open opportunity was found in the inspected pages.</p> : (
        <ol className="divide-y divide-line rounded-lg border border-line">
          {open.slice(0, 5).map((item) => (
            <li key={item.key} className="space-y-1 px-4 py-3 text-sm">
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1"><PriorityPill priority={item.priority} />
                <span className="text-xs text-muted">{GROUP_LABELS[item.group]} · {BASIS_LABELS[item.basis]}</span></p>
              <Link to={`${view.href('opportunities')}#${encodeURIComponent(item.key)}`} className="font-medium text-primary hover:underline">{item.title}</Link>
              <p className="text-secondary">{item.opportunity}</p>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}

function Coverage({ view, data }: { view: CompetitorView; data: CompetitorReportData }) {
  const report = data.report;
  if (!report) return null;
  return (
    <Section title="What was read" description="Each website is its homepage and up to ten pages from its sitemap.">
      <ul className="divide-y divide-line rounded-lg border border-line">
        {report.sites.map((site) => (
          <li key={site.id} className="flex flex-col gap-x-6 gap-y-0.5 px-4 py-2.5 text-sm sm:flex-row sm:items-baseline sm:justify-between">
            <span className="min-w-0 break-words font-medium text-primary">{site.own ? 'Your website' : (
              <Link to={view.href('overview', { site: site.id })} className="hover:underline">{site.name}</Link>)}
              <span className="ml-2 font-normal text-muted">{site.domain === site.name ? '' : site.domain}</span></span>
            <span className="text-xs text-secondary">{coverageText(site)}{site.last_failed && site.pages_inspected > 0 ? ' · earlier reading: the latest one failed' : ''}</span>
          </li>
        ))}
      </ul>
      <details className="mt-3 text-xs text-secondary">
        <summary className="w-fit font-medium hover:text-primary">Limits of this comparison ({report.limitations.length})</summary>
        <ul className="mt-1.5 list-disc space-y-0.5 pl-5">{report.limitations.map((line) => <li key={line}>{line}</li>)}</ul>
      </details>
    </Section>
  );
}

function LatestChanges({ view }: { view: CompetitorView }) {
  const changes = useCompetitorChanges(view.projectId, { competitorId: null, status: 'new' });
  return (
    <Section title="Latest changes" actions={<Link to={view.href('changes')} className={MORE}>All changes</Link>}>
      {changes.isPending ? <InlineLoading label="Loading changes" />
        : changes.isError || !changes.data ? <InlineError message={errorMessage(changes.error, 'Could not load the changes.')} onRetry={() => void changes.refetch()} />
        : changes.data.changes.length === 0 ? <p className="text-sm text-secondary">No new change to review. A change needs two readings of the same page.</p>
        : <ul className="divide-y divide-line rounded-lg border border-line">{changes.data.changes.slice(0, 3).map((change) => <ChangeItem key={change.id} change={change} />)}</ul>}
    </Section>
  );
}

export function OverviewTab({ view }: { view: CompetitorView }) {
  const { overview } = view;
  const report = useCompetitorReport(view.projectId);
  if (overview.competitors.length === 0) {
    return (
      <div className="space-y-8">
        <EmptyState title="No competitors added" description="Add up to five competitor websites. Asimply reads their public pages and compares them with yours. No Search Console data is needed."
          actionLabel={view.canEdit ? 'Add competitor' : undefined} onAction={() => view.onAdd()} />
        <Suggestions view={view} />
      </div>
    );
  }
  const readable = overview.competitors.filter((item) => item.last?.usable).length;
  return (
    <div className="space-y-8">
      <RunStatus view={view} />
      {!overview.has_business_context && (
        <Notice role="note" tone="warning" title="Your business context is empty"
          action={view.canEdit && <Button asChild size="sm" variant="outline"><Link to={projectPath(view.projectId, 'settings', 'business-context')}>Add it</Link></Button>}>
          Services, keywords and most opportunities are matched to the services, locations and customers written there.
        </Notice>
      )}
      <MetricStrip label="Competitor summary">
        <Metric label="Competitors read" value={`${readable} of ${overview.competitors.length}`} />
        <Metric label="Open opportunities" value={overview.opportunities.open} detail={overview.report ? `${overview.opportunities.high} high priority` : 'After the first analysis'} />
        <Metric label="In the Action Plan" value={overview.opportunities.task_created} />
        <Metric label="Changes to review" value={overview.new_changes} />
      </MetricStrip>
      {report.isPending ? <InlineLoading label="Loading the comparison" />
        : report.isError ? <InlineError message={errorMessage(report.error, 'Could not load the comparison.')} onRetry={() => void report.refetch()} />
        : !report.data?.report ? (
          <EmptyState title="No comparison yet" description={isActive(overview.runs[0]) ? 'The first analysis is running. This page updates by itself.'
            : 'Start an analysis to read the public pages of your competitors and your own website.'} />
        ) : (
          <>
            <TopOpportunities view={view} data={report.data} />
            <div className="grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-8 xl:grid-cols-2">
              <Coverage view={view} data={report.data} />
              <LatestChanges view={view} />
            </div>
          </>
        )}
      <Suggestions view={view} />
    </div>
  );
}
