import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Comparison } from '@/src/lib/api/auditLinkSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { auditPath } from '../auditParams';
import { runReference, SCOPE_LABELS } from '../model';
import { SKIP_REASONS } from '../overviewModel';
import { errorMessage, useAuditOverview } from '../useAudit';
import { InlineError, InlineLoading } from './states';

type ComparedRun = Comparison['runs']['base'];

const MANIFEST: Record<string, string> = { recorded: 'Recorded with the analysis', homepage_v1: 'Implied by homepage engine v1' };
const number = (value: number) => value.toLocaleString('en');

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-secondary">{label}</dt>
      <dd className="min-w-0 text-right text-primary">{children}</dd>
    </div>
  );
}

/** Pages fetched, failed and skipped (with reasons), from the run's own summary; "Not recorded" when it has none. */
function PageFacts({ projectId, runId }: { projectId: string; runId: string }) {
  const overview = useAuditOverview(projectId, runId);
  if (overview.isPending) return <InlineLoading label="Loading analysis facts" />;
  if (overview.isError) return <InlineError message={errorMessage(overview.error, 'Could not load the analysis facts.')} onRetry={() => void overview.refetch()} />;
  const summary = overview.data?.summary ?? null;
  if (!summary) {
    return <Fact label="Pages">{overview.data ? `${number(overview.data.pages.fetched)} fetched · skipped pages not recorded` : 'Not available'}</Fact>;
  }
  const reasons = Object.entries(summary.crawl_limitations.skipped_by_reason).filter(([, count]) => count > 0);
  return (
    <>
      <Fact label="Pages fetched">{number(summary.pages_fetched)}</Fact>
      <Fact label="Pages not fetched">{number(summary.pages_failed)}</Fact>
      <Fact label="Pages skipped">
        {number(summary.pages_skipped)}
        {reasons.length > 0 && (
          <span className="block text-xs text-muted">
            {reasons.map(([reason, count]) => `${SKIP_REASONS[reason] ?? reason}: ${number(count)}`).join(' · ')}
          </span>
        )}
      </Fact>
    </>
  );
}

function RunCard({ projectId, role, run }: { projectId: string; role: 'Baseline' | 'Current'; run: ComparedRun }) {
  return (
    <section aria-label={`${role} analysis`} className="min-w-0 flex-1 space-y-2.5 px-4 py-3.5 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-primary">
          {role} <span className="font-mono font-normal text-secondary">{runReference(run.id)}</span>
        </h3>
        <Link to={auditPath(projectId, 'overview', { runId: run.id })} className="font-medium text-accent hover:underline">
          Open results<span className="sr-only"> of the {role.toLowerCase()} analysis</span>
        </Link>
      </div>
      <dl className="space-y-1">
        <Fact label="Requested">{formatDateTime(run.created_at)}</Fact>
        <Fact label="Scope">{run.scope ? SCOPE_LABELS[run.scope] : 'Not recorded'}</Fact>
        <Fact label="Coverage">{run.partial ? <span className="font-medium">Partial crawl</span> : 'Complete'}</Fact>
        <PageFacts projectId={projectId} runId={run.id} />
        <Fact label="Engine">{run.engine_version ?? 'Not recorded'}</Fact>
        <Fact label="Rule versions">{run.manifest ? MANIFEST[run.manifest] ?? run.manifest : 'Not recorded'}</Fact>
      </dl>
    </section>
  );
}

/** Baseline (older) on the left or top, current (newer) on the right or below: the direction of every change shown. */
export function CompareRunBand({ projectId, comparison }: { projectId: string; comparison: Comparison }) {
  return (
    <div className="flex flex-col divide-y divide-line rounded-lg border border-line md:flex-row md:divide-x md:divide-y-0">
      <RunCard projectId={projectId} role="Baseline" run={comparison.runs.base} />
      <RunCard projectId={projectId} role="Current" run={comparison.runs.compared} />
    </div>
  );
}
