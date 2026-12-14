import { Link } from 'react-router-dom';
import { Section } from '@/src/components/shared/Section';
import { Skeleton } from '@/src/components/ui/skeleton';
import type { SeoPerformance } from '@/src/lib/api/seoSchemas';
import { lastFinalDate, reportingRange, formatRange } from '../dateRange';
import { formatCount, formatCtr, formatPosition } from '../format';
import { seoPath } from '../seoParams';
import { useGscConfigured, useSeoPerformance, useSeoStatus } from '../useSeo';
import { useMonitoringStatus } from '../monitoring/useMonitoring';
import { connectionText } from './SeoHeader';
import { indexingSummary, isUnseen } from './NoVisibility';
import { MeasuredLabel } from './primitives';

function Totals({ current }: { current: SeoPerformance['current'] }) {
  const ctr = current.ctr ?? (current.clicks !== null && current.impressions ? current.clicks / current.impressions : null);
  const rows = [
    ['Clicks', formatCount(current.clicks, true)], ['Impressions', formatCount(current.impressions, true)],
    ['CTR', formatCtr(ctr)], ['Average position', formatPosition(current.position)],
  ];
  return (
    <dl className="divide-y divide-line border-y border-line text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-baseline justify-between gap-3 py-1.5">
          <dt className="text-secondary">{label}</dt>
          <dd className="font-semibold tabular-nums text-primary">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Project Overview summary: connection state, the last 28 collected days and open opportunities, linking to SEO Intelligence. */
export function SeoOverviewCard({ projectId }: { projectId: string }) {
  const status = useSeoStatus(projectId);
  const configured = useGscConfigured();
  const end = lastFinalDate(status.data, 'web');
  const scope = end ? { searchType: 'web' as const, range: reportingRange(end, 28, false) } : null;
  const performance = useSeoPerformance(projectId, scope);
  const connection = status.data?.connection ?? null;
  const notConfigured = configured.data === false && (!connection || connection.status === 'disconnected');
  const open = status.data?.insights?.recommendations_open;
  const monitoring = useMonitoringStatus(projectId);
  const alerts = monitoring.data ? monitoring.data.alerts.new + monitoring.data.alerts.investigating : 0;

  return (
    <Section title="Search visibility" meta={scope && <MeasuredLabel>Measured</MeasuredLabel>}
      actions={<Link to={seoPath(projectId)} className="text-sm font-medium text-accent hover:underline">SEO Intelligence</Link>}>
      {status.isPending ? <Skeleton className="h-32 w-full" />
        : status.isError ? <p className="text-sm text-secondary">The Search Console status could not be loaded.</p>
        : (
          <div className="space-y-2">
            {scope && (performance.data && isUnseen(performance.data) ? (
              <p className="text-sm text-primary">
                Google did not show this website in web search in this period. <span className="text-secondary">{indexingSummary(status.data.inspections)}</span>
              </p>
            ) : performance.data ? <Totals current={performance.data.current} />
              : performance.isError ? <p className="text-sm text-secondary">Search performance could not be loaded.</p>
              : <Skeleton className="h-32 w-full" />)}
            <p className={scope ? 'text-xs text-muted' : 'text-sm text-secondary'}>
              {notConfigured ? 'Search Console is not configured on this server' : scope && connection?.status === 'active'
                ? `Search Console, ${formatRange(scope.range.start, scope.range.end)}` : connectionText(status.data)}
              {open !== undefined && (
                <> · <Link to={seoPath(projectId, 'opportunities')} className="hover:underline">{open} open {open === 1 ? 'opportunity' : 'opportunities'}</Link></>
              )}
              {alerts > 0 && (
                <> · <Link to={seoPath(projectId, 'monitoring')} className="hover:underline">{alerts} open {alerts === 1 ? 'alert' : 'alerts'}</Link></>
              )}
            </p>
          </div>
        )}
    </Section>
  );
}
