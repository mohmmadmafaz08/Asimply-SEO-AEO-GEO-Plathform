import { Link } from 'react-router-dom';
import type { SeoKeywordIdea } from '@/src/lib/api/seoSchemas';
import { EmptyState } from '@/src/components/shared/States';
import { StatusText } from '@/src/components/shared/Dot';
import { errorMessage } from '@/src/features/audit/useAudit';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { projectPath } from '@/src/features/workspace/sections';
import { IntentBadge } from '../../components/primitives';
import { SaveKeywordButton } from '../../components/SaveKeywordButton';
import { RefreshInsightsButton } from '../../components/TopOpportunities';
import { COVERAGE_LABELS, groupIdeas, IDEA_KIND_LABELS, ideaAction } from '../../keywordIdeas';
import { useSeoKeywordIdeas } from '../../useSeo';
import type { SeoView } from '../../view';

const COVERAGE_TONES = { covered: 'success', partial: 'medium', none: 'neutral' } as const;

function IdeaRow({ idea, view }: { idea: SeoKeywordIdea; view: SeoView }) {
  const pageKey = idea.page?.page_key ?? null;
  return (
    <li className="grid gap-x-6 gap-y-1.5 px-4 py-3 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] md:items-start">
      <div className="min-w-0 space-y-0.5">
        <p className="text-sm font-medium text-primary">{idea.phrase}</p>
        <p className="text-xs text-muted">
          {IDEA_KIND_LABELS[idea.kind]} · Intent:{' '}
          {idea.intent === 'unknown' ? 'not clear from the wording' : <IntentBadge intent={idea.intent} signals={idea.intent_signals} />}
          {idea.observed_in_search_console && <span className="text-accent"> · Also a Search Console query</span>}
        </p>
      </div>
      <div className="min-w-0 space-y-0.5 text-sm">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <StatusText tone={COVERAGE_TONES[idea.coverage]}>{COVERAGE_LABELS[idea.coverage]}</StatusText>
          {idea.page && (pageKey
            ? (
              <button type="button" onClick={() => view.update({ page: pageKey })} className="min-w-0 break-all text-left text-xs text-accent hover:underline">
                {idea.page.title ?? idea.page.url}
              </button>
            ) : <span className="break-all text-xs text-secondary">{idea.page.title ?? idea.page.url}</span>)}
        </p>
        <p className="text-secondary">{ideaAction(idea)}</p>
      </div>
      <SaveKeywordButton view={view} keyword={idea.phrase} source="manual" savedId={idea.saved?.id ?? null} />
    </li>
  );
}

/** Phrases built from the business context, compared with the audited pages. Suggestions, never measured queries. */
export function KeywordIdeas({ view }: { view: SeoView }) {
  const result = useSeoKeywordIdeas(view.projectId);
  const contextHref = projectPath(view.projectId, 'settings', 'business-context');
  return (
    <div className="space-y-5">
      <p className="max-w-3xl text-sm text-secondary">
        <strong className="font-medium text-primary">Keyword ideas</strong> combine the services, locations and customers in your{' '}
        <Link to={contextHref} className="text-accent underline underline-offset-2">business context</Link> and compare them with the titles, descriptions and main
        headings of your audited pages. They are suggestions, not measured searches: Asimply has no search volume, difficulty, cost or ranking data.
      </p>
      {result.isPending ? <InlineLoading label="Loading keyword ideas" />
        : result.isError || !result.data ? <InlineError message={errorMessage(result.error, 'Could not load keyword ideas.')} onRetry={() => void result.refetch()} />
        : result.data.items.length === 0 ? (
          <EmptyState title="No keyword ideas yet"
            description="Ideas are built when insights are refreshed. They need a completed Website Audit and at least one product or service in the business context."
            secondaryAction={<RefreshInsightsButton view={view} />} />
        ) : groupIdeas(result.data.items).map((group) => (
          <section key={group.cluster} aria-label={group.cluster} className="space-y-2">
            <h3 className="text-sm font-semibold text-primary">{group.cluster}</h3>
            <ul className="divide-y divide-line rounded-lg border border-line">
              {group.items.map((idea) => <IdeaRow key={idea.phrase_hash} idea={idea} view={view} />)}
            </ul>
          </section>
        ))}
    </div>
  );
}
