import { KEYWORD_VIEWS, type KeywordView } from '../seoParams';
import type { SeoView } from '../view';
import { SearchDataState } from '../components/SearchDataState';
import { ContentCandidates } from './keywords/ContentCandidates';
import { KeywordIdeas } from './keywords/KeywordIdeas';
import { KeywordOpportunities } from './keywords/KeywordOpportunities';
import { QueryList } from './keywords/QueryList';
import { SavedKeywords } from './keywords/SavedKeywords';
import { cn } from '@/src/lib/utils';
import { StrategyPanel } from '@/src/features/ai/StrategyPanel';

const VIEW_LABELS: Record<KeywordView, string> = { queries: 'Search Console queries', ideas: 'Keyword ideas', opportunities: 'Keyword opportunities',
  content: 'Content candidates', saved: 'Saved keywords', strategy: 'AI strategy' };

/**
 * Separate keyword views, never merged: measured queries, ideas from the business context, opportunities derived from them, phrases from the site's content,
 * and saved keywords.
 */
export function KeywordsTab({ view }: { view: SeoView }) {
  const active = view.search.view;
  return (
    <div className="space-y-5">
      <div role="tablist" aria-label="Keyword source" className="inline-flex max-w-full flex-wrap gap-0.5 rounded-md bg-track p-0.5">
        {KEYWORD_VIEWS.map((id) => (
          <button key={id} type="button" role="tab" aria-selected={active === id}
            onClick={() => view.update({ view: id, q: null, sort: null, intent: null, relevance: null, saved: null, tag: null, recType: null })}
            className={cn('h-7 rounded-sm px-3 text-sm font-medium transition-colors pointer-coarse:h-9',
              active === id ? 'bg-raised text-primary shadow-sm' : 'text-secondary hover:text-primary')}>
            {VIEW_LABELS[id]}
          </button>
        ))}
      </div>
      <div role="tabpanel" aria-label={VIEW_LABELS[active]}>
        {active === 'strategy' ? <StrategyPanel projectId={view.projectId} canEdit={view.canEdit} />
          : active === 'ideas' ? <KeywordIdeas view={view} />
          : active === 'content' ? <ContentCandidates view={view} />
          : active === 'saved' ? <SavedKeywords view={view} />
          : active === 'opportunities' ? <KeywordOpportunities view={view} />
          : view.webScope ? <QueryList view={view} scope={view.webScope} />
          : <SearchDataState view={view} what="Search Console queries" />}
      </div>
    </div>
  );
}
