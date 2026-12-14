import { Skeleton } from '@/src/components/ui/skeleton';
import { ErrorState } from '@/src/components/shared/States';
import { errorMessage } from '@/src/features/audit/useAudit';
import type { SeoView } from '../view';
import { UpdateTimeline } from '../updates/UpdateTimeline';
import { UpdateDetailView } from '../updates/UpdateDetailView';
import { UpdatesStatus } from '../updates/UpdatesStatus';
import { useSearchUpdates } from '../updates/useUpdates';

/**
 * Google's official algorithm updates and incidents (shared by every workspace), each with this project's deterministic
 * impact assessment from its own Search Console data. An open update (?update=) shows its impact, investigation and
 * recovery plan. Works without Search Console too: the timeline is Google's, the assessment says what data is missing.
 */
export function UpdatesTab({ view }: { view: SeoView }) {
  const list = useSearchUpdates(view.projectId);
  if (list.isPending) {
    return <div className="space-y-4" role="status" aria-label="Loading algorithm updates"><Skeleton className="h-7 w-48" /><Skeleton className="h-20 w-full" /><Skeleton className="h-64 w-full" /></div>;
  }
  if (list.isError || !list.data) {
    return <ErrorState title="Could not load algorithm updates" message={errorMessage(list.error, 'Algorithm updates could not be loaded.')} onRetry={() => void list.refetch()} />;
  }
  if (view.search.update) return <UpdateDetailView view={view} updateId={view.search.update} list={list.data} />;
  return (
    <div className="space-y-10">
      <UpdatesStatus view={view} list={list.data} />
      <UpdateTimeline view={view} list={list.data} />
    </div>
  );
}
