import { StatusText } from '@/src/components/shared/Dot';
import { EmptyState } from '@/src/components/shared/States';
import type { CompetitiveKeyword } from '@/src/lib/api/competitorSchemas';
import { normalizeKeyword } from '@/src/lib/api/seoKeywords';
import { PageUrl } from '@/src/features/audit/components/primitives';
import { IntentBadge } from '@/src/features/seo/components/primitives';
import { SaveKeywordButton } from '@/src/features/seo/components/SaveKeywordButton';
import { KEYWORD_KIND_LABELS, STATE_HELP, STATE_LABELS, STATE_TONES } from '../format';
import { useSavedKeywordIds } from '../useCompetitors';
import type { CompetitorView } from '../view';
import { Quotes } from './Quotes';

function KeywordRow({ view, item, savedId }: { view: CompetitorView; item: CompetitiveKeyword; savedId: string | null }) {
  return (
    <li className="grid gap-x-6 gap-y-2 px-4 py-3 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] md:items-start">
      <div className="min-w-0 space-y-0.5">
        <p className="break-words text-sm font-medium text-primary">{item.phrase}</p>
        <p className="text-xs text-muted">{KEYWORD_KIND_LABELS[item.kind]} · Intent: {item.intent === 'unknown' ? 'not clear from the wording' : <IntentBadge intent={item.intent} />}</p>
        {item.in_search_console && <p className="text-xs text-accent">Also one of your Search Console queries</p>}
      </div>
      <div className="min-w-0 space-y-1 text-sm">
        <p className="flex flex-wrap items-center gap-x-2" title={STATE_HELP[item.coverage]}><span className="text-xs text-muted">Your website</span><StatusText tone={STATE_TONES[item.coverage]}>{STATE_LABELS[item.coverage]}</StatusText></p>
        {item.target_page && <PageUrl url={item.target_page} />}
        <details><summary className="w-fit text-xs font-medium text-accent hover:underline">Where the words come from<span className="sr-only"> for {item.phrase}</span></summary>
          <div className="mt-2"><Quotes items={item.evidence} label={`Evidence for ${item.phrase}`} /></div></details>
      </div>
      <SaveKeywordButton view={view} keyword={item.phrase} source="competitor" savedId={savedId} />
    </li>
  );
}

/** Phrases from competitor titles and headings that match the business context. Inferred, never called a ranking keyword. */
export function KeywordSuggestions({ view, items }: { view: CompetitorView; items: CompetitiveKeyword[] }) {
  const saved = useSavedKeywordIds(view.projectId);
  if (items.length === 0) {
    return <EmptyState title="No keyword suggestion" description="Suggestions need your services in the business context and competitor pages that name them." />;
  }
  const clusters = [...new Set(items.map((item) => item.cluster))];
  return (
    <div className="space-y-6">
      <p className="max-w-3xl text-sm text-secondary">
        Inferred from words in competitor titles and headings that match your business context. Asimply does not know which keywords a competitor ranks for, or how often a phrase is searched.
      </p>
      {clusters.map((cluster) => (
        <section key={cluster} aria-label={cluster} className="space-y-2">
          <h3 className="text-sm font-semibold text-primary">{cluster}</h3>
          <ul className="divide-y divide-line rounded-lg border border-line">
            {items.filter((item) => item.cluster === cluster).map((item) => (
              <KeywordRow key={item.phrase} view={view} item={item} savedId={saved.data?.[normalizeKeyword(item.phrase)] ?? null} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
