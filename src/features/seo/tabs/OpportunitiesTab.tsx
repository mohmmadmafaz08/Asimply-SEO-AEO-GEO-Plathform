import type { Priority, RecommendationType } from '@/src/lib/api/seoSchemas';
import { EmptyState } from '@/src/components/shared/States';
import { formatDateTime } from '@/src/lib/utils';
import { errorMessage } from '@/src/features/audit/useAudit';
import { useCursorPages } from '@/src/features/audit/cursorPages';
import { Pager } from '@/src/features/audit/components/primitives';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { formatRange } from '../dateRange';
import { PRIORITY_LABELS, RECOMMENDATION_CATEGORIES, RECOMMENDATION_LABELS } from '../format';
import { PRIORITIES, RECOMMENDATION_TYPES } from '../seoParams';
import { useSeoRecommendations } from '../useSeo';
import type { SeoView } from '../view';
import { ChipFilter, FilterRow, SearchBox } from '../components/controls';
import { ToggleChip } from '../components/primitives';
import { RecommendationItems } from '../components/RecommendationItems';
import { ThresholdSettings } from '../components/ThresholdSettings';
import { RefreshInsightsButton } from '../components/TopOpportunities';

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item) => b.includes(item));

const PAGE_SIZE = 25;

/** Deterministic recommendations (engine-versioned) with their evidence; filters and counts come from the server. */
export function OpportunitiesTab({ view }: { view: SeoView }) {
  const { search } = view;
  const filters = { q: search.q || undefined, type: search.recType.length ? search.recType : undefined,
    priority: search.priority.length ? search.priority : undefined, status: search.status };
  const pages = useCursorPages(JSON.stringify(filters));
  const result = useSeoRecommendations(view.projectId, { filters, cursor: pages.cursor, limit: PAGE_SIZE });
  const insights = result.data?.insights ?? null;
  const filtered = Boolean(filters.q || filters.type || filters.priority);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-[10px] border border-[var(--border)] bg-[var(--surface-subtle)] p-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1 text-[12px] leading-5 text-[var(--text-secondary)]">
          <p className="text-[13px] font-medium text-[var(--text-primary)]">How opportunities are found</p>
          <p>Fixed, versioned rules compare measured Search Console data with the latest Website Audit, its stored internal links, Google URL
            Inspection results and the business context. Each item lists its evidence, sources, limitations, an estimated effort and how to validate
            a change. Overlapping items are merged. They are suggestions to review, not predictions of rankings, traffic or revenue.</p>
          {insights ? (
            <p>
              Generated {formatDateTime(insights.generated_at)} · engine {insights.engine_version}
              {insights.period_start && insights.period_end && <> · Search Console period {formatRange(insights.period_start, insights.period_end)}</>}
              {!insights.search_console_included && ' · without Search Console data'}
              {!insights.audit_run_id && ' · without a Website Audit'}
            </p>
          ) : result.data && <p>Insights have not been generated yet.</p>}
        </div>
        <RefreshInsightsButton view={view} label={insights ? 'Refresh insights' : 'Generate insights'} />
      </div>
      <ThresholdSettings view={view} />
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Category">
        <span className="mr-1 text-[12px] text-[var(--text-secondary)]">Category</span>
        {RECOMMENDATION_CATEGORIES.map((category) => {
          const pressed = sameSet(search.recType, category.types);
          return (
            <ToggleChip key={category.label} pressed={pressed} onClick={() => view.update({ recType: pressed ? null : category.types })}>
              {category.label}
            </ToggleChip>
          );
        })}
      </div>
      <FilterRow>
        <SearchBox value={search.q} onChange={(q) => view.update({ q })} label="Search opportunities" placeholder="Search opportunities" />
        <div className="flex gap-1.5" role="group" aria-label="Status">
          <ToggleChip pressed={search.status === 'open'} onClick={() => view.update({ status: 'open' })}>Open</ToggleChip>
          <ToggleChip pressed={search.status === 'no_longer_detected'} onClick={() => view.update({ status: 'no_longer_detected' })}>No longer detected</ToggleChip>
        </div>
      </FilterRow>
      <ChipFilter label="Priority" options={PRIORITIES} selected={search.priority} labels={PRIORITY_LABELS as Record<Priority, string>}
        counts={result.data?.counts.by_priority} onChange={(priority) => view.update({ priority })} />
      <ChipFilter label="Type" options={RECOMMENDATION_TYPES} selected={search.recType} labels={RECOMMENDATION_LABELS as Record<RecommendationType, string>}
        counts={result.data?.counts.by_type} onChange={(recType) => view.update({ recType })} />
      {result.isPending ? <InlineLoading label="Loading opportunities" />
        : result.isError || !result.data ? <InlineError message={errorMessage(result.error, 'Could not load opportunities.')} onRetry={() => void result.refetch()} />
        : result.data.total === 0 ? (
          <EmptyState title={filtered ? 'No opportunities match these filters' : search.status === 'open' ? 'No open opportunities' : 'Nothing has stopped being detected'}
            description={filtered ? 'Clear a filter to see more.'
              : !insights ? 'Generate insights to evaluate the rules against Search Console data, the latest Website Audit and the business context.'
              : search.status === 'open' ? 'The current rules found nothing to act on in the available data. More data (a longer Search Console history or a new audit) can change this.'
              : 'Recommendations that a later refresh no longer detects are listed here.'}
            actionLabel={filtered ? 'Clear filters' : undefined} onAction={() => view.update({ q: null, recType: null, priority: null })} />
        ) : (
          <>
            <p className="text-[12px] text-[var(--text-secondary)]">{result.data.total} {search.status === 'open' ? 'open' : 'no longer detected'} · highest priority first</p>
            <RecommendationItems items={result.data.items} onOpen={(id) => view.update({ rec: id })} />
            <Pager label="Opportunity pages" pageNumber={pages.pageNumber} pageSize={PAGE_SIZE} total={result.data.total} hasMore={result.data.has_more}
              snapshot="final" onPrevious={pages.previous} onNext={() => result.data?.next_cursor && pages.next(result.data.next_cursor)} />
          </>
        )}
    </div>
  );
}
