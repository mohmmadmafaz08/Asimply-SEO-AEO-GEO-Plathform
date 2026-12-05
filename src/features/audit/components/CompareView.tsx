import { useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronLeft } from 'lucide-react';
import { EmptyState, ErrorState } from '@/src/components/shared/States';
import { Button } from '@/src/components/ui/button';
import { auditPath } from '../auditParams';
import { applyCompareChange, type CompareChange, comparePath, comparisonQuery, parseCompareSearch } from '../compareParams';
import { runReference, SCOPE_LABELS } from '../model';
import { resolvePair } from '../comparePair';
import { errorMessage, useRunHistory } from '../useAudit';
import { useComparison } from '../useComparison';
import { useDebounced } from '../useDebounced';
import { ComparePairPicker } from './ComparePairPicker';
import { ComparisonDetail } from './ComparisonDetail';
import { ComparisonExplorer } from './ComparisonExplorer';
import { ComparePairProblem } from './ComparePairProblem';
import { CompareRunBand } from './CompareRunBand';
import { ComparisonSummary } from './ComparisonSummary';
import { toggle } from './FilterControls';
import { AuditSkeleton } from './states';

/**
 * /audit/compare: two finished analyses of the project, baseline (older) → current (newer). The pair comes from the
 * URL; without one, the latest finished analysis and its previous one of the same scope are proposed and written to
 * the URL (shareable). An explicit pair is never replaced: the server's reason is shown instead.
 */
export function CompareView({ projectId }: { projectId: string }) {
  const [params, setParams] = useSearchParams();
  const search = parseCompareSearch(params);
  const history = useRunHistory(projectId);
  const runs = history.data?.pages.flatMap((page) => page.items);
  const resolution = resolvePair(search.baseId, search.currentId, runs, Boolean(history.hasNextPage));
  const pair = resolution.kind === 'pair' ? resolution : null;
  // Same rule as the other audit views: changes apply to the latest URL, never to this render's copy.
  const update = (change: CompareChange) =>
    setParams(applyCompareChange(new URLSearchParams(window.location.search), change), { replace: true });

  const needMore = resolution.kind === 'need_more' && history.hasNextPage && !history.isFetchingNextPage;
  useEffect(() => { if (needMore) void history.fetchNextPage(); }, [needMore, history]);
  const proposed = pair && pair.source !== 'explicit' ? `${pair.baseId}:${pair.currentId}` : null;
  useEffect(() => {
    if (!proposed) return;
    const [baseId, currentId] = proposed.split(':');
    setParams(applyCompareChange(new URLSearchParams(window.location.search), { baseId, currentId }), { replace: true });
  }, [proposed, setParams]);

  // One request for the overview and the explorer's first page (same key); search is sent once typing pauses.
  const query = useDebounced(search.filters.query);
  const input = { filters: comparisonQuery({ ...search.filters, query }), sort: search.filters.sort };
  const comparison = useComparison(projectId, pair?.baseId || null, pair?.currentId || null, { ...input, cursor: null });

  const body = () => {
    if (history.isPending || resolution.kind === 'loading' || resolution.kind === 'need_more') return <AuditSkeleton />;
    if (history.isError) return <ErrorState message={errorMessage(history.error, 'Could not load analysis history.')} onRetry={() => void history.refetch()} />;
    if (resolution.kind === 'insufficient') {
      const { latest, alternative } = resolution;
      const description = latest
        ? `A comparison needs two successful analyses of the same scope. The latest successful analysis (${runReference(latest.id)}, ${SCOPE_LABELS[latest.scope]}) has no earlier successful analysis of that scope.`
        : 'A comparison needs two successful analyses of the same scope. This project has no successful analysis yet.';
      return (
        <EmptyState title="Two finished analyses of the same scope are needed" description={description}
          secondaryAction={(
            <>
              {alternative && (
                <Button asChild size="sm"><Link to={comparePath(projectId, { baseId: alternative.baseId, currentId: alternative.currentId })}>
                  Compare the latest two {alternative.scope === 'site' ? 'full-site' : 'homepage'} analyses</Link></Button>
              )}
              <Button asChild size="sm" variant="outline"><Link to={auditPath(projectId, 'history')}>Open analysis history</Link></Button>
            </>
          )} />
      );
    }
    if (resolution.kind === 'unknown_run') {
      return <ComparePairProblem projectId={projectId} baseId={search.baseId ?? ''} currentId={search.currentId ?? ''} reason={null} />;
    }
    if (resolution.kind === 'no_partner') {
      return (
        <ComparePairProblem projectId={projectId} baseId={search.baseId ?? ''} currentId={search.currentId ?? ''}
          reason={resolution.side === 'baseline' ? 'no_older_partner' : 'no_newer_partner'} />
      );
    }
    if (!pair) return null;
    const result = () => {
      if (comparison.isPending) return <AuditSkeleton />;
      if (comparison.isError) return <ErrorState message={errorMessage(comparison.error, 'Could not compare these analyses.')} onRetry={() => void comparison.refetch()} />;
      const data = comparison.data;
      if (!data || data.kind === 'incompatible') {
        return <ComparePairProblem projectId={projectId} baseId={pair.baseId} currentId={pair.currentId} reason={data ? data.reason : null} />;
      }
      return (
        <div className="space-y-5">
          <CompareRunBand projectId={projectId} comparison={data.comparison} />
          <ComparisonSummary comparison={data.comparison} selected={search.filters.classes}
            onToggle={(cls) => update((latest) => ({ filters: { ...latest.filters, classes: toggle(latest.filters.classes, cls) }, item: null }))} />
          <ComparisonExplorer projectId={projectId} baseId={pair.baseId} currentId={pair.currentId} filters={search.filters} input={input}
            onFiltersChange={(change) => update((latest) => ({ filters: change(latest.filters), item: null }))}
            itemHref={(fingerprint) => comparePath(projectId, { baseId: pair.baseId, currentId: pair.currentId, filters: search.filters, item: fingerprint })} />
        </div>
      );
    };
    return (
      <div className="space-y-4">
        <ComparePairPicker runs={runs ?? []} baseId={pair.baseId} currentId={pair.currentId} hasMore={Boolean(history.hasNextPage)}
          loadingMore={history.isFetchingNextPage} onLoadMore={() => void history.fetchNextPage()}
          onChange={(next) => update({ ...next, item: null })} />
        {result()}
        {search.item && (
          <ComparisonDetail projectId={projectId} baseId={pair.baseId} currentId={pair.currentId} fingerprint={search.item}
            onClose={() => update({ item: null })} />
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <Link to={auditPath(projectId, 'history')} className="inline-flex items-center gap-0.5 text-[12px] font-medium text-[var(--accent)] hover:underline">
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />Analysis history
        </Link>
        <h1 className="text-[16px] font-semibold text-[var(--text-primary)]">Compare analyses</h1>
        <p className="text-[13px] text-[var(--text-secondary)]">How findings changed from a baseline analysis to a later one. Not a score or a trend.</p>
      </div>
      {body()}
    </div>
  );
}
