import { KEYWORD_VIEWS, type KeywordView } from '../seoParams';
import type { SeoView } from '../view';
import { SearchDataState } from '../components/SearchDataState';
import { ContentCandidates } from './keywords/ContentCandidates';
import { KeywordOpportunities } from './keywords/KeywordOpportunities';
import { QueryList } from './keywords/QueryList';
import { SavedKeywords } from './keywords/SavedKeywords';
import { StrategyPanel } from '@/src/features/ai/StrategyPanel';

const VIEW_LABELS: Record<KeywordView, string> = { queries: 'Search Console queries', opportunities: 'Keyword opportunities',
  content: 'Content candidates', saved: 'Saved keywords', strategy: 'AI strategy' };

/**
 * Separate keyword views, never merged: measured queries, opportunities derived from them, phrases from the site's content,
 * and saved keywords.
 */
export function KeywordsTab({ view }: { view: SeoView }) {
  const active = view.search.view;
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Keyword source" className="inline-flex flex-wrap gap-1 rounded-[8px] border border-[var(--border)] p-1">
        {KEYWORD_VIEWS.map((id) => (
          <button key={id} type="button" role="tab" aria-selected={active === id}
            onClick={() => view.update({ view: id, q: null, sort: null, intent: null, relevance: null, saved: null, tag: null, recType: null })}
            className={active === id ? 'rounded-[6px] bg-[var(--accent-soft)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)]'
              : 'rounded-[6px] px-3 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}>
            {VIEW_LABELS[id]}
          </button>
        ))}
      </div>
      <div role="tabpanel" aria-label={VIEW_LABELS[active]}>
        {active === 'strategy' ? <StrategyPanel projectId={view.projectId} canEdit={view.canEdit} />
          : active === 'content' ? <ContentCandidates view={view} />
          : active === 'saved' ? <SavedKeywords view={view} />
          : active === 'opportunities' ? <KeywordOpportunities view={view} />
          : view.webScope ? <QueryList view={view} scope={view.webScope} />
          : <SearchDataState view={view} what="Search Console queries" />}
      </div>
    </div>
  );
}
