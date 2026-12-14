import { Skeleton } from '@/src/components/ui/skeleton';
import { ErrorState } from '@/src/components/shared/States';
import { errorMessage } from '@/src/features/audit/useAudit';
import type { SeoView } from '../view';
import { SearchDataState } from '../components/SearchDataState';
import { AlertList } from '../monitoring/AlertList';
import { MonitoredItems } from '../monitoring/MonitoredItems';
import { MonitoringStatusPanel } from '../monitoring/MonitoringStatusPanel';
import { useMonitoringStatus } from '../monitoring/useMonitoring';

/**
 * Continuous Search Console monitoring: freshness and schedule, alerts detected by deterministic rules, and the keywords
 * and pages the team chose to monitor. Without a connection and without any evaluation, it shows the connect state.
 */
export function MonitoringTab({ view }: { view: SeoView }) {
  const status = useMonitoringStatus(view.projectId);
  if (status.isPending) {
    return <div className="space-y-4" role="status" aria-label="Loading monitoring"><Skeleton className="h-7 w-48" /><Skeleton className="h-24 w-full" /><Skeleton className="h-64 w-full" /></div>;
  }
  if (status.isError || !status.data) {
    return <ErrorState title="Could not load monitoring" message={errorMessage(status.error, 'Monitoring could not be loaded.')} onRetry={() => void status.refetch()} />;
  }
  const data = status.data;
  const neverRan = !data.evaluation && data.alerts.new + data.alerts.investigating === 0;
  if (!data.connection && neverRan && !view.webScope) return <SearchDataState view={view} what="Search Console monitoring" />;
  return (
    <div className="space-y-10">
      <MonitoringStatusPanel projectId={view.projectId} status={data} canEdit={view.canEdit} onConnect={view.onConnect} />
      <AlertList view={view} status={data} />
      <MonitoredItems view={view} />
    </div>
  );
}
