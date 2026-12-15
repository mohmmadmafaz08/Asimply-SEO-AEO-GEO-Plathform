import { Link } from 'react-router-dom';
import { errorMessage } from '@/src/features/audit/useAudit';
import { DetailSection } from '@/src/features/audit/components/primitives';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { ChangeItem } from './components/ChangeItem';
import { competitorPath } from './competitorParams';
import { useCompetitorContext } from './useCompetitors';

/**
 * Competitor changes whose observation period overlaps a measured period (an alert or an official update). Context for a
 * person to look into: only the time overlaps, and the competitors' own results are unknown.
 */
export function CompetitorContext({ projectId, start, end }: { projectId: string; start: string; end: string }) {
  const result = useCompetitorContext(projectId, start, end);
  const link = <Link to={competitorPath(projectId, 'changes', { show: 'all' })} className="text-accent hover:underline">Open competitor changes</Link>;
  const data = result.data;
  return (
    <DetailSection title="Competitor changes in this period">
      {result.isPending ? <InlineLoading label="Loading competitor changes" />
        : result.isError ? <InlineError message={errorMessage(result.error, 'Could not load competitor changes.')} onRetry={() => void result.refetch()} />
        : !data || data.competitors === 0 ? <p className="text-sm text-secondary">No competitor is listed, so nothing was observed. <Link to={competitorPath(projectId)} className="text-accent hover:underline">Add competitors</Link></p>
        : data.changes.length === 0 ? (
          <p className="text-sm text-secondary">{data.analyses === 0 ? 'Competitor websites were not read in this period, so Asimply cannot say whether they changed.'
            : 'The competitor pages read in this period show no change that Asimply reports.'}</p>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-secondary">
              Worth investigating, not an explanation: these changes fall in the same period. Asimply does not know how the competitors performed in search, or whether a change had any effect on your results.
            </p>
            <ul className="divide-y divide-line rounded-lg border border-line">{data.changes.map((change) => <ChangeItem key={change.id} change={change} />)}</ul>
            <p className="text-sm">{link}</p>
          </div>
        )}
    </DetailSection>
  );
}
