import type { Intent, Relevance, SeoCandidate } from '@/src/lib/api/seoSchemas';
import { EmptyState } from '@/src/components/shared/States';
import { errorMessage } from '@/src/features/audit/useAudit';
import { useCursorPages } from '@/src/features/audit/cursorPages';
import { Pager } from '@/src/features/audit/components/primitives';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { INTENT_LABELS, RELEVANCE_LABELS } from '../../format';
import { INTENTS, RELEVANCES } from '../../seoParams';
import { useSeoCandidates } from '../../useSeo';
import type { SeoView } from '../../view';
import { ChipFilter, FilterRow, SearchBox, SortSelect } from '../../components/controls';
import { IntentBadge } from '../../components/primitives';
import { SaveKeywordButton } from '../../components/SaveKeywordButton';

const PAGE_SIZE = 25; // the server's default page size (no limit is sent)
type CandidateSort = 'pages' | 'phrase';
const SORTS: { id: CandidateSort; label: string }[] = [{ id: 'pages', label: 'Most pages' }, { id: 'phrase', label: 'Phrase (A–Z)' }];

function where(candidate: SeoCandidate): string {
  const { title, description, h1, subheading } = candidate.occurrences;
  return [title && `title ${title}`, description && `description ${description}`, h1 && `H1 ${h1}`, subheading && `subheadings ${subheading}`]
    .filter(Boolean).join(' · ');
}

/** Phrases found in the site's own titles, descriptions and headings. Labelled as content candidates, not search demand. */
export function ContentCandidates({ view }: { view: SeoView }) {
  const { search } = view;
  const sort: CandidateSort = search.sort === 'phrase' ? 'phrase' : 'pages';
  const filters = { q: search.q || undefined, relevance: search.relevance.length ? search.relevance : undefined,
    intent: search.intent.length ? search.intent : undefined };
  const pages = useCursorPages(JSON.stringify([filters, sort]));
  const result = useSeoCandidates(view.projectId, { filters, sort, cursor: pages.cursor });
  const filtered = Boolean(filters.q || filters.relevance || filters.intent);

  return (
    <div className="space-y-3">
      <p className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-[12px] leading-5 text-[var(--text-secondary)]">
        <strong className="font-medium text-[var(--text-primary)]">Content candidates</strong> are phrases extracted from your pages' titles, meta
        descriptions and headings in the latest Website Audit. They show what the site talks about, not how often anyone searches for them.
      </p>
      <FilterRow>
        <SearchBox value={search.q} onChange={(q) => view.update({ q })} label="Search content candidates" placeholder="Search phrases" />
        <SortSelect value={sort} options={SORTS} onChange={(value) => view.update({ sort: value === 'pages' ? null : value })} />
      </FilterRow>
      <ChipFilter label="Relevance" options={RELEVANCES} selected={search.relevance} labels={RELEVANCE_LABELS as Record<Relevance, string>}
        onChange={(relevance) => view.update({ relevance })} />
      <ChipFilter label="Intent (inferred)" options={INTENTS} selected={search.intent} labels={INTENT_LABELS as Record<Intent, string>}
        onChange={(intent) => view.update({ intent })} />
      {result.isPending ? <InlineLoading label="Loading content candidates" />
        : result.isError || !result.data ? <InlineError message={errorMessage(result.error, 'Could not load content candidates.')} onRetry={() => void result.refetch()} />
        : result.data.total === 0 ? (
          <EmptyState title={filtered ? 'No candidates match these filters' : 'No content candidates yet'}
            description={filtered ? 'Clear a filter or search for another phrase.'
              : 'Candidates are extracted when insights are generated from a completed Website Audit. Run an audit, then refresh insights on the Opportunities tab.'}
            actionLabel={filtered ? 'Clear filters' : undefined} onAction={() => view.update({ q: null, relevance: null, intent: null })} />
        ) : (
          <>
            <ul className="divide-y divide-[var(--border)] rounded-[8px] border border-[var(--border)]" aria-label="Content candidates">
              {result.data.items.map((candidate) => (
                <li key={candidate.phrase_hash} className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[13px] text-[var(--text-primary)]">
                      {candidate.phrase}
                      <IntentBadge intent={candidate.intent} signals={candidate.intent_signals} />
                      {candidate.observed_in_search_console && (
                        <span className="rounded-[4px] bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] text-[var(--accent)]">Also a Search Console query</span>
                      )}
                    </div>
                    <p className="text-[12px] text-[var(--text-secondary)]">
                      {RELEVANCE_LABELS[candidate.relevance]} · {candidate.page_count} {candidate.page_count === 1 ? 'page' : 'pages'} · {where(candidate)}
                      {candidate.business_terms.length > 0 && <> · matches: {candidate.business_terms.join(', ')}</>}
                    </p>
                  </div>
                  <SaveKeywordButton view={view} keyword={candidate.phrase} source="content" savedId={candidate.saved?.id ?? null} />
                </li>
              ))}
            </ul>
            <Pager label="Candidate pages" pageNumber={pages.pageNumber} pageSize={PAGE_SIZE} total={result.data.total} hasMore={result.data.has_more}
              snapshot="final" onPrevious={pages.previous} onNext={() => result.data?.next_cursor && pages.next(result.data.next_cursor)} />
            <p className="text-[12px] text-[var(--text-secondary)]">Extractor {result.data.items[0]?.extractor_version}</p>
          </>
        )}
    </div>
  );
}
