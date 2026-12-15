import { Button } from '@/src/components/ui/button';
import { NativeSelect } from '@/src/components/ui/native-select';
import { EmptyState } from '@/src/components/shared/States';
import { errorMessage } from '@/src/features/audit/useAudit';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { Segmented } from '@/src/features/seo/components/primitives';
import { ChangeItem } from '../components/ChangeItem';
import { FREQUENCY_LABELS } from '../format';
import { useCompetitorChanges, useReviewChanges } from '../useCompetitors';
import type { CompetitorView } from '../view';

/** Confirmed differences between two readings of the same competitor pages, with a review state for the team. */
export function ChangesTab({ view }: { view: CompetitorView }) {
  const { from, show } = view.search;
  const result = useCompetitorChanges(view.projectId, { competitorId: from, status: show === 'new' ? 'new' : null });
  const review = useReviewChanges(view.projectId);
  const { competitors, frequency, new_changes } = view.overview;
  const readTwice = competitors.some((item) => item.analyses > 1);
  return (
    <div className="space-y-5">
      <p className="max-w-3xl text-sm text-secondary">
        Only pages read both times are compared. A page that was not read again is not reassessed, and is never reported as removed. A change on a competitor website does not explain a
        change in your own results. Readings: {FREQUENCY_LABELS[frequency].toLowerCase()}.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Segmented label="Changes to show" value={show} onChange={(next) => view.update({ show: next })} options={[{ id: 'new', label: `To review ${new_changes}` }, { id: 'all', label: 'All' }]} />
        {competitors.length > 1 && (
          <NativeSelect aria-label="Competitor" value={from ?? ''} onChange={(event) => view.update({ from: event.target.value || null })}>
            <option value="">All competitors</option>
            {competitors.map((item) => <option key={item.id} value={item.id}>{item.name ?? item.domain}</option>)}
          </NativeSelect>
        )}
        {view.canEdit && show === 'new' && from === null && new_changes > 1 && (
          <Button size="sm" variant="outline" loading={review.isPending} onClick={() => review.mutate({ ids: null, reviewed: true })}>Mark all reviewed</Button>
        )}
      </div>
      {review.error && <p role="alert" className="text-sm text-critical">{errorMessage(review.error, 'Could not update the changes.')}</p>}
      {result.isPending ? <InlineLoading label="Loading changes" />
        : result.isError || !result.data ? <InlineError message={errorMessage(result.error, 'Could not load the changes.')} onRetry={() => void result.refetch()} />
        : result.data.changes.length === 0 ? (
          <EmptyState title={show === 'new' ? 'No change to review' : 'No change recorded'}
            description={readTwice ? 'The pages that were read more than once show no difference that Asimply reports.' : 'A change needs two readings of the same website. Run another analysis later, or set a schedule under Competitors.'} />
        ) : (
          <>
            {result.data.total > result.data.changes.length && <p className="text-xs text-secondary">The latest {result.data.changes.length} of {result.data.total} changes.</p>}
            <ul aria-label="Competitor changes" className="divide-y divide-line rounded-lg border border-line">
              {result.data.changes.map((change) => (
                <ChangeItem key={change.id} change={change} actions={view.canEdit && (
                  <Button size="sm" variant="ghost" disabled={review.isPending} onClick={() => review.mutate({ ids: [change.id], reviewed: change.status === 'new' })}>
                    {change.status === 'new' ? 'Mark reviewed' : 'Mark as new'}
                  </Button>
                )} />
              ))}
            </ul>
          </>
        )}
    </div>
  );
}
