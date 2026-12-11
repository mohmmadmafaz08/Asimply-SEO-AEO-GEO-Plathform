import { Section } from '@/src/components/shared/Section';
import { auditPath } from '@/src/features/audit/auditParams';
import { EMPTY_FILTERS } from '@/src/features/audit/model';
import { useAuditOverview } from '@/src/features/audit/useAudit';
import { FixFirst } from '@/src/features/audit/components/FixFirst';
import { useAnalysisRuns } from '@/src/features/analysis/useAnalysisRuns';

const ROWS = 5;

/** The most severe website issues of the latest finished analysis. Shown only when there are any. */
export function FixFirstSection({ projectId }: { projectId: string }) {
  const runs = useAnalysisRuns(projectId);
  const runId = runs.data?.latestSucceeded?.id ?? null;
  const overview = useAuditOverview(projectId, runId);
  const total = overview.data?.counts.website_findings ?? 0;
  if (!runId || total === 0) return null;
  return (
    <Section title="Fix first" description="The most severe website issues from the latest analysis.">
      <FixFirst projectId={projectId} runId={runId} total={total} rows={ROWS}
        findingHref={(findingId) => auditPath(projectId, 'issues', { findingId })}
        viewAllHref={auditPath(projectId, 'issues', { filters: { ...EMPTY_FILTERS, source: 'website' } })} />
    </Section>
  );
}
