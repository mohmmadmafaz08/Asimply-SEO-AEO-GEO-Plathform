import { Link } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Skeleton } from '@/src/components/ui/skeleton';
import { lastFinalDate, reportingRange, formatRange } from '../dateRange';
import { formatCount, formatPosition } from '../format';
import { seoPath } from '../seoParams';
import { useGscConfigured, useSeoPerformance, useSeoStatus } from '../useSeo';
import { connectionText } from './SeoHeader';
import { MeasuredLabel } from './primitives';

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

  return (
    <Card className="h-fit">
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle>SEO Intelligence</CardTitle>
          <Link to={seoPath(projectId)} className="text-[12px] font-medium text-[var(--accent)] hover:underline">Open</Link>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 text-[13px]">
        {status.isPending ? <Skeleton className="h-16 w-full" />
          : status.isError ? <p className="text-[var(--text-secondary)]">The Search Console status could not be loaded.</p>
          : (
            <>
              <p className="text-[var(--text-primary)]">{notConfigured ? 'Search Console is not configured on this server' : connectionText(status.data)}</p>
              {scope && (
                performance.data ? (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--text-secondary)]">
                      {formatRange(scope.range.start, scope.range.end)} <MeasuredLabel>Measured</MeasuredLabel>
                    </div>
                    <dl className="grid grid-cols-3 gap-2">
                      <div><dt className="text-[12px] text-[var(--text-secondary)]">Clicks</dt><dd className="font-semibold tabular-nums">{formatCount(performance.data.current.clicks, true)}</dd></div>
                      <div><dt className="text-[12px] text-[var(--text-secondary)]">Impressions</dt><dd className="font-semibold tabular-nums">{formatCount(performance.data.current.impressions, true)}</dd></div>
                      <div><dt className="text-[12px] text-[var(--text-secondary)]">Avg. position</dt><dd className="font-semibold tabular-nums">{formatPosition(performance.data.current.position)}</dd></div>
                    </dl>
                  </div>
                ) : performance.isError ? <p className="text-[12px] text-[var(--text-secondary)]">Search performance could not be loaded.</p>
                  : <Skeleton className="h-10 w-full" />
              )}
              {open !== undefined && <p className="text-[12px] text-[var(--text-secondary)]">{open} open {open === 1 ? 'opportunity' : 'opportunities'}</p>}
            </>
          )}
      </CardContent>
    </Card>
  );
}
