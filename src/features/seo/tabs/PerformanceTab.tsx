import type { SeoScope } from '@/src/lib/api/seoApi';
import { EmptyState, ErrorState } from '@/src/components/shared/States';
import { Skeleton } from '@/src/components/ui/skeleton';
import { errorMessage } from '@/src/features/audit/useAudit';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { useSeoPerformance, useSeoRows } from '../useSeo';
import type { SeoView } from '../view';
import { ChangesPanel } from '../components/ChangesPanel';
import { KpiTiles } from '../components/KpiTiles';
import { Panel } from '../components/Panel';
import { CoverageNote, MeasuredLabel } from '../components/primitives';
import { RowTable } from '../components/RowTable';
import { SearchDataState } from '../components/SearchDataState';
import { LazyTrendChart } from '../components/LazyTrendChart';
import { isUnseen } from '../components/NoVisibility';
import { Notice } from '@/src/components/shared/Notice';
import { Button } from '@/src/components/ui/button';
import { Link } from 'react-router-dom';

const DEVICE_LABELS: Record<string, string> = { DESKTOP: 'Desktop', MOBILE: 'Mobile', TABLET: 'Tablet' };
// Search Console reports countries as ISO 3166-1 alpha-3 codes; they are shown as reported.
const countryLabel = (code: string) => (code === 'zzz' ? 'Unknown region (ZZZ)' : code.toUpperCase());

function Breakdown({ view, scope, dimension }: { view: SeoView; scope: SeoScope; dimension: 'device' | 'country' }) {
  const rows = useSeoRows(view.projectId, scope, { dimension, filters: {}, sort: 'clicks', cursor: null, limit: dimension === 'device' ? 10 : 15 });
  const title = dimension === 'device' ? 'By device' : 'By country';
  return (
    <Panel title={title} label={<MeasuredLabel>Measured</MeasuredLabel>}>
      {rows.isPending ? <InlineLoading label={`Loading ${title.toLowerCase()}`} />
        : rows.isError || !rows.data ? <InlineError message={errorMessage(rows.error, 'Could not load the breakdown.')} onRetry={() => void rows.refetch()} />
        : rows.data.items.length === 0 ? <p className="text-sm text-secondary">No rows in this range.</p>
        : (
          <div className="space-y-2">
            <RowTable items={rows.data.items} keyLabel={dimension === 'device' ? 'Device' : 'Country'} caption={`Search performance ${title.toLowerCase()}`}
              comparing={scope.range.compareStart !== null}
              renderKey={(item) => (dimension === 'device' ? DEVICE_LABELS[item.key] ?? item.key : countryLabel(item.key))} />
            {rows.data.total > rows.data.returned && (
              <p className="text-xs text-secondary">Showing the top {rows.data.returned} of {rows.data.total} by clicks.</p>
            )}
            <CoverageNote coverage={rows.data.coverage} />
          </div>
        )}
    </Panel>
  );
}

export function PerformanceTab({ view }: { view: SeoView }) {
  const scope = view.typeScope;
  const performance = useSeoPerformance(view.projectId, scope);
  if (!view.webScope && !scope) return <SearchDataState view={view} />;
  if (!scope) {
    return <EmptyState title={`No ${view.search.type} search data collected`}
      description="Search Console has not reported data for this search type for the property, or it has not been collected yet. Choose another search type above." />;
  }
  if (performance.isPending) {
    return <div className="space-y-3" role="status" aria-label="Loading search performance"><Skeleton className="h-24 w-full" /><Skeleton className="h-72 w-full" /></div>;
  }
  if (performance.isError || !performance.data) {
    return <ErrorState title="Could not load search performance" message={errorMessage(performance.error, 'Search performance could not be loaded.')}
      onRetry={() => void performance.refetch()} />;
  }
  return (
    <div className="space-y-10">
      {isUnseen(performance.data) && (
        <Notice title="Google reported no impressions in this range"
          action={<Button asChild variant="outline"><Link to={view.href('overview')}>See what to do next</Link></Button>}>
          The days below were collected, so these are real zeros.
        </Notice>
      )}
      <Panel title="Totals" label={<MeasuredLabel />}>
        <KpiTiles performance={performance.data} />
      </Panel>
      <Panel title="Daily trend" label={<MeasuredLabel>Measured · final days only</MeasuredLabel>}>
        <LazyTrendChart performance={performance.data} />
      </Panel>
      <ChangesPanel view={view} scope={scope} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-10 2xl:grid-cols-2">
        <Breakdown view={view} scope={scope} dimension="device" />
        <Breakdown view={view} scope={scope} dimension="country" />
      </div>
    </div>
  );
}
