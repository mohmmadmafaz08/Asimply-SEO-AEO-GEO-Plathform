import type { SeoScope } from '@/src/lib/api/seoApi';
import { Skeleton } from '@/src/components/ui/skeleton';
import { ErrorState } from '@/src/components/shared/States';
import { errorMessage } from '@/src/features/audit/useAudit';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { AiSummaryPanel } from '@/src/features/ai/AiSummaryPanel';
import { useSeoPerformance, useSeoRows } from '../useSeo';
import type { SeoView } from '../view';
import { ChangesPanel } from '../components/ChangesPanel';
import { KpiTiles } from '../components/KpiTiles';
import { Panel } from '../components/Panel';
import { MeasuredLabel } from '../components/primitives';
import { RowTable } from '../components/RowTable';
import { SearchDataState } from '../components/SearchDataState';
import { TopOpportunities } from '../components/TopOpportunities';
import { LazyTrendChart } from '../components/LazyTrendChart';
import { AiShortcuts, ServiceKeywords } from '../components/NewSiteGuide';
import { isUnseen, NoVisibility } from '../components/NoVisibility';
import { FixFirstSection } from '@/src/features/overview/FixFirstSection';

function SearchSummary({ view, scope }: { view: SeoView; scope: SeoScope }) {
  const performance = useSeoPerformance(view.projectId, scope);
  if (performance.isPending) {
    return <div className="space-y-3" role="status" aria-label="Loading search performance"><Skeleton className="h-7 w-48" /><Skeleton className="h-[78px] w-full" /><Skeleton className="h-64 w-full" /></div>;
  }
  if (performance.isError || !performance.data) {
    return <ErrorState title="Could not load search performance" message={errorMessage(performance.error, 'Search performance could not be loaded.')}
      onRetry={() => void performance.refetch()} />;
  }
  return (
    <Panel title="Search performance" label={<MeasuredLabel />} moreHref={view.href('performance')} moreLabel="Search Performance">
      <KpiTiles performance={performance.data} />
      <LazyTrendChart performance={performance.data} />
    </Panel>
  );
}

function TopRows({ view, scope, dimension }: { view: SeoView; scope: SeoScope; dimension: 'query' | 'page' }) {
  const rows = useSeoRows(view.projectId, scope, { dimension, filters: {}, sort: 'clicks', cursor: null, limit: 5 });
  const title = dimension === 'query' ? 'Top queries' : 'Top pages';
  return (
    <Panel title={title} label={<MeasuredLabel>Measured · by clicks</MeasuredLabel>} moreHref={view.href(dimension === 'query' ? 'keywords' : 'pages')}>
      {rows.isPending ? <InlineLoading label={`Loading ${title.toLowerCase()}`} />
        : rows.isError || !rows.data ? <InlineError message={errorMessage(rows.error, 'Could not load Search Console rows.')} onRetry={() => void rows.refetch()} />
        : rows.data.items.length === 0 ? <p className="text-sm text-secondary">No {dimension === 'query' ? 'queries' : 'pages'} with impressions in this range.</p>
        : (
          <RowTable items={rows.data.items} keyLabel={dimension === 'query' ? 'Query' : 'Page'} caption={title} comparing={false}
            renderKey={dimension === 'page' ? (item) => <span className="font-mono text-xs">{item.key}</span> : undefined}
            onOpen={(item) => (dimension === 'query' ? view.update({ query: item.key_hash }) : item.page_key && view.update({ page: item.page_key }))} />
        )}
    </Panel>
  );
}

export function OverviewTab({ view }: { view: SeoView }) {
  const scope = view.webScope;
  const performance = useSeoPerformance(view.projectId, scope);
  if (scope && performance.data && isUnseen(performance.data)) {
    return (
      <div className="space-y-10">
        <NoVisibility view={view} performance={performance.data} />
        <TopOpportunities view={view} title="What to do next" />
        <ServiceKeywords view={view} />
        <FixFirstSection projectId={view.projectId} />
        <AiSummaryPanel projectId={view.projectId} />
        <AiShortcuts view={view} />
      </div>
    );
  }
  return (
    <div className="space-y-10">
      {scope ? <SearchSummary view={view} scope={scope} /> : <SearchDataState view={view} />}
      <AiSummaryPanel projectId={view.projectId} />
      <TopOpportunities view={view} />
      {scope && scope.range.compareStart && <ChangesPanel view={view} scope={scope} compact />}
      {scope && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-10 2xl:grid-cols-2">
          <TopRows view={view} scope={scope} dimension="query" />
          <TopRows view={view} scope={scope} dimension="page" />
        </div>
      )}
    </div>
  );
}
