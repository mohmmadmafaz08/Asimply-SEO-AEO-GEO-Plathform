import { RefreshCw } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { errorMessage } from '@/src/features/audit/useAudit';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { useRefreshInsights, useSeoRecommendations } from '../useSeo';
import type { SeoView } from '../view';
import { Panel } from './Panel';
import { RecommendationItems } from './RecommendationItems';

export function RefreshInsightsButton({ view, label = 'Refresh insights' }: { view: SeoView; label?: string }) {
  const refresh = useRefreshInsights(view.projectId);
  if (!view.canEdit) return null;
  return (
    <div className="flex flex-col items-start gap-1">
      <Button size="sm" variant="outline" disabled={refresh.isPending} onClick={() => refresh.mutate()}>
        <RefreshCw className={refresh.isPending ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'} aria-hidden="true" />{refresh.isPending ? 'Refreshing…' : label}
      </Button>
      {refresh.error && <p role="alert" className="text-[12px] text-[var(--critical)]">{errorMessage(refresh.error, 'Could not refresh the insights.')}</p>}
    </div>
  );
}

/** The five highest-priority open recommendations (server order: priority, then demand). */
export function TopOpportunities({ view }: { view: SeoView }) {
  const result = useSeoRecommendations(view.projectId, { filters: { status: 'open' }, cursor: null, limit: 5 });
  return (
    <Panel title="Top opportunities" moreHref={view.href('opportunities')} moreLabel="All opportunities">
      {result.isPending ? <InlineLoading label="Loading opportunities" />
        : result.isError || !result.data ? <InlineError message={errorMessage(result.error, 'Could not load opportunities.')} onRetry={() => void result.refetch()} />
        : result.data.insights === null ? (
          <div className="space-y-2 text-[13px] text-[var(--text-secondary)]">
            <p>Insights have not been generated for this project yet. They are built from Search Console data, the latest Website Audit and the business context.</p>
            <RefreshInsightsButton view={view} label="Generate insights" />
          </div>
        )
        : result.data.items.length === 0 ? <p className="text-[13px] text-[var(--text-secondary)]">The current rules found no open opportunities in the available data.</p>
        : <RecommendationItems items={result.data.items} onOpen={(id) => view.update({ rec: id })} />}
    </Panel>
  );
}
