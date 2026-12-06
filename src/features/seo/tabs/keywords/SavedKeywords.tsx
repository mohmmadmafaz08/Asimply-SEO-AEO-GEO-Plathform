import { type FormEvent, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { EmptyState } from '@/src/components/shared/States';
import { normalizeKeyword } from '@/src/lib/api/seoKeywords';
import { errorMessage } from '@/src/features/audit/useAudit';
import { useCursorPages } from '@/src/features/audit/cursorPages';
import { Pager } from '@/src/features/audit/components/primitives';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { formatCount, formatCtr, formatPosition } from '../../format';
import { useSaveKeyword, useSeoSavedKeywords } from '../../useSeo';
import { listScope, searchDataReason, type SeoView } from '../../view';
import { FilterRow, SearchBox } from '../../components/controls';
import { DeltaText, IntentBadge, ToggleChip } from '../../components/primitives';
import { clicksChange, Stat } from '../../components/RowTable';
import { SaveKeywordButton } from '../../components/SaveKeywordButton';
import { TagEditor } from './TagEditor';

const PAGE_SIZE = 25;
const SOURCE_TEXT = { search_console: 'From Search Console', content: 'From content', manual: 'Added manually' } as const;

function AddKeyword({ view }: { view: SeoView }) {
  const [text, setText] = useState('');
  const save = useSaveKeyword(view.projectId, view.organizationId);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const keyword = normalizeKeyword(text);
    if (keyword) save.mutate({ keyword, source: 'manual' }, { onSuccess: () => setText('') });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-1">
      <div className="flex gap-1.5">
        <Input value={text} onChange={(event) => setText(event.target.value)} maxLength={200} aria-label="Keyword to track" placeholder="Add a keyword to track"
          className="h-8 sm:w-64" />
        <Button size="sm" type="submit" disabled={save.isPending || !normalizeKeyword(text)}><Plus className="h-3.5 w-3.5" aria-hidden="true" />Add</Button>
      </div>
      {save.error && <p role="alert" className="text-[12px] text-[var(--critical)]">{errorMessage(save.error, 'Could not save the keyword.')}</p>}
    </form>
  );
}

/** Keywords the team chose to track. Metrics are Search Console's for the range, or "—" when the query was not observed. */
export function SavedKeywords({ view }: { view: SeoView }) {
  const { search } = view;
  const scope = listScope(view);
  const filters = { q: search.q || undefined, tag: search.tag ? [search.tag] : undefined };
  const pages = useCursorPages(JSON.stringify([scope, filters]));
  const result = useSeoSavedKeywords(view.projectId, scope, { filters, cursor: pages.cursor });
  const reason = searchDataReason(view);
  const comparing = scope.range.compareStart !== null;

  return (
    <div className="space-y-3">
      <FilterRow>
        <SearchBox value={search.q} onChange={(q) => view.update({ q })} label="Search saved keywords" placeholder="Search saved keywords" />
        {view.canEdit && <AddKeyword view={view} />}
      </FilterRow>
      {result.data && result.data.tags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by tag">
          <span className="mr-1 text-[12px] text-[var(--text-secondary)]">Tag</span>
          {result.data.tags.map((tag) => (
            <ToggleChip key={tag} pressed={search.tag === tag} onClick={() => view.update({ tag: search.tag === tag ? null : tag })}>{tag}</ToggleChip>
          ))}
        </div>
      )}
      {reason && <p className="text-[12px] text-[var(--text-secondary)]">{reason}</p>}
      {result.isPending ? <InlineLoading label="Loading saved keywords" />
        : result.isError || !result.data ? <InlineError message={errorMessage(result.error, 'Could not load saved keywords.')} onRetry={() => void result.refetch()} />
        : result.data.total === 0 ? (
          <EmptyState title={filters.q || filters.tag ? 'No saved keywords match' : 'No saved keywords yet'}
            description={filters.q || filters.tag ? 'Clear the search or tag filter.'
              : 'Save queries from Search Console or phrases from content candidates, or add a keyword above, to track them here.'}
            actionLabel={filters.q || filters.tag ? 'Clear filters' : undefined} onAction={() => view.update({ q: null, tag: null })} />
        ) : (
          <>
            <p className="text-[12px] text-[var(--text-secondary)]">{result.data.total} saved · sorted A–Z</p>
            <ul className="divide-y divide-[var(--border)] rounded-[8px] border border-[var(--border)]" aria-label="Saved keywords">
              {result.data.items.map((item) => (
                <li key={item.id} className="space-y-2 px-3 py-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
                        {item.observed_in_range
                          ? <button type="button" className="text-left text-[var(--text-primary)] hover:underline" onClick={() => view.update({ query: item.key_hash })}>{item.keyword}</button>
                          : <span className="text-[var(--text-primary)]">{item.keyword}</span>}
                        <IntentBadge intent={item.intent} signals={item.intent_signals} />
                      </div>
                      <p className="text-[11px] text-[var(--text-secondary)]">
                        {SOURCE_TEXT[item.source]}{!item.observed_in_range && view.webScope && ' · not observed in Search Console in this range'}
                      </p>
                    </div>
                    <SaveKeywordButton view={view} keyword={item.keyword} source="search_console" savedId={item.id} />
                  </div>
                  <dl className="grid grid-cols-2 gap-2 text-[12px] sm:grid-cols-5">
                    <Stat label="Clicks" value={formatCount(item.current?.clicks)} />
                    <Stat label="Impressions" value={formatCount(item.current?.impressions)} />
                    <Stat label="CTR" value={formatCtr(item.current?.ctr)} />
                    <Stat label="Avg. position" value={formatPosition(item.current?.position)} />
                    {comparing && <Stat label="Clicks change" value={<DeltaText value={clicksChange(item.current, item.previous)} />} />}
                  </dl>
                  <TagEditor projectId={view.projectId} id={item.id} keyword={item.keyword} tags={item.tags} canEdit={view.canEdit} />
                </li>
              ))}
            </ul>
            <Pager label="Saved keyword pages" pageNumber={pages.pageNumber} pageSize={PAGE_SIZE} total={result.data.total} hasMore={result.data.has_more}
              snapshot="final" onPrevious={pages.previous} onNext={() => result.data?.next_cursor && pages.next(result.data.next_cursor)} />
          </>
        )}
    </div>
  );
}
