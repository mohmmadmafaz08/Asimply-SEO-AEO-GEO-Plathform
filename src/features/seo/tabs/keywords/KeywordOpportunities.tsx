import type { RecommendationType } from '@/src/lib/api/seoSchemas';
import { EmptyState } from '@/src/components/shared/States';
import { errorMessage } from '@/src/features/audit/useAudit';
import { useCursorPages } from '@/src/features/audit/cursorPages';
import { Pager } from '@/src/features/audit/components/primitives';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { RECOMMENDATION_LABELS } from '../../format';
import { useSeoRecommendations } from '../../useSeo';
import type { SeoView } from '../../view';
import { ChipFilter, FilterRow, SearchBox } from '../../components/controls';
import { RecommendationItems } from '../../components/RecommendationItems';

/** Query-level opportunity types, in the order shown as filters. */
export const KEYWORD_OPPORTUNITY_TYPES = ['low_ctr', 'near_first_page', 'emerging_query', 'declining_query', 'content_gap',
  'possible_overlap', 'metadata_alignment', 'intent_mismatch'] as const satisfies readonly RecommendationType[];
const PAGE_SIZE = 25;

/**
 * Keyword opportunities from measured Search Console queries (high impressions with low CTR, striking distance, new and
 * declining queries, content gaps, possible cannibalization). Thresholds are listed in each item's evidence.
 */
export function KeywordOpportunities({ view }: { view: SeoView }) {
  const { search } = view;
  const selected = search.recType.filter((type) => (KEYWORD_OPPORTUNITY_TYPES as readonly string[]).includes(type));
  const filters = { q: search.q || undefined, type: selected.length ? selected : [...KEYWORD_OPPORTUNITY_TYPES], status: 'open' as const };
  const pages = useCursorPages(JSON.stringify(filters));
  const result = useSeoRecommendations(view.projectId, { filters, cursor: pages.cursor, limit: PAGE_SIZE });
  const data = result.data;
  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-secondary">
        Built from measured Search Console queries only: no search volume, keyword difficulty or traffic estimates are used or shown. Open an item to
        see its evidence, the thresholds it used and how to validate a change.
      </p>
      <FilterRow>
        <SearchBox value={search.q} onChange={(q) => view.update({ q })} label="Search keyword opportunities" placeholder="Search keyword opportunities" />
      </FilterRow>
      <ChipFilter label="Type" options={KEYWORD_OPPORTUNITY_TYPES} selected={selected} labels={RECOMMENDATION_LABELS}
        counts={data?.counts.by_type} onChange={(recType) => view.update({ recType })} />
      {result.isPending ? <InlineLoading label="Loading keyword opportunities" />
        : result.isError || !data ? <InlineError message={errorMessage(result.error, 'Could not load keyword opportunities.')} onRetry={() => void result.refetch()} />
        : data.total === 0 ? (
          <EmptyState title={search.q || selected.length ? 'No keyword opportunities match these filters' : 'No keyword opportunities'}
            description={!data.insights ? 'Generate insights on the Opportunities tab to evaluate the rules.'
              : !data.insights.search_console_included ? 'The last generation had no Search Console data; keyword opportunities need measured queries.'
              : 'No measured query met the evidence thresholds in the last generation. Until Google shows the site more often, use the keyword ideas.'}
            actionLabel={search.q || selected.length ? 'Clear filters' : 'See keyword ideas'}
            onAction={() => view.update(search.q || selected.length ? { q: null, recType: null } : { view: 'ideas' })} />
        ) : (
          <>
            <RecommendationItems items={data.items} onOpen={(id) => view.update({ rec: id })} />
            <Pager label="Keyword opportunity pages" pageNumber={pages.pageNumber} pageSize={PAGE_SIZE} total={data.total} hasMore={data.has_more}
              snapshot="final" onPrevious={pages.previous} onNext={() => data.next_cursor && pages.next(data.next_cursor)} />
          </>
        )}
    </div>
  );
}
