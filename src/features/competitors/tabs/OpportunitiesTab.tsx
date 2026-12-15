import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { EmptyState } from '@/src/components/shared/States';
import type { CompetitorReportData } from '@/src/lib/api/competitorSchemas';
import { errorMessage } from '@/src/features/audit/useAudit';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { Segmented } from '@/src/features/seo/components/primitives';
import { KeywordSuggestions } from '../components/KeywordSuggestions';
import { OpportunityCard } from '../components/OpportunityCard';
import { StrategistPanel } from '../components/StrategistPanel';
import { DECISIONS, type OpportunityView } from '../competitorParams';
import { DECISION_LABELS, decisionOf } from '../format';
import { useCompetitorReport } from '../useCompetitors';
import type { CompetitorView } from '../view';

const VIEW_LABELS: Record<OpportunityView, string> = { plan: 'Opportunities', keywords: 'Keyword suggestions', strategist: 'AI strategist' };
const EMPTY: Record<(typeof DECISIONS)[number], string> = {
  open: 'The rules found nothing to act on in the inspected pages, or you have decided on every item.', task_created: 'Opportunities you add to the Action Plan are listed here.',
  dismissed: 'Opportunities you dismiss are listed here and can be restored.', past: 'Opportunities that a later comparison no longer finds are listed here.',
};

function Plan({ view, data }: { view: CompetitorView; data: CompetitorReportData }) {
  const { hash } = useLocation();
  // A link from the overview names the item: bring it into view once the list is on the page.
  useEffect(() => {
    if (hash.length > 1) document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView({ block: 'start' });
  }, [hash]);
  const count = (id: (typeof DECISIONS)[number]) => data.opportunities.filter((item) => decisionOf(item) === id).length;
  const items = data.opportunities.filter((item) => decisionOf(item) === view.search.decision);
  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-secondary">
        Fixed, versioned rules compare the inspected pages with your website and business context. These are suggestions to review, not forecasts of traffic, rankings or revenue.
      </p>
      <Segmented label="Decision" value={view.search.decision} onChange={(decision) => view.update({ decision })}
        options={DECISIONS.map((id) => ({ id, label: `${DECISION_LABELS[id]} ${count(id)}` }))} />
      {items.length === 0 ? <EmptyState title="Nothing here" description={EMPTY[view.search.decision]} />
        : <ul className="space-y-3">{items.map((item) => <OpportunityCard key={item.key} view={view} item={item} />)}</ul>}
    </div>
  );
}

/** What to change on the own website, from fixed rules; keyword suggestions; and the optional AI strategist. */
export function OpportunitiesTab({ view }: { view: CompetitorView }) {
  const result = useCompetitorReport(view.projectId);
  const current = view.search.view;
  return (
    <div className="space-y-6">
      <Segmented label="Opportunity area" value={current} onChange={(next) => view.update({ view: next })}
        options={(['plan', 'keywords', 'strategist'] as const).map((id) => ({ id, label: VIEW_LABELS[id] }))} />
      {current === 'strategist' ? <StrategistPanel view={view} />
        : result.isPending ? <InlineLoading label="Loading opportunities" />
        : result.isError ? <InlineError message={errorMessage(result.error, 'Could not load the opportunities.')} onRetry={() => void result.refetch()} />
        : !result.data?.report ? <EmptyState title="No opportunities yet" description="Add a competitor and start an analysis. Opportunities are built from the comparison." />
        : current === 'keywords' ? <KeywordSuggestions view={view} items={result.data.report.keywords} />
        : <Plan view={view} data={result.data} />}
    </div>
  );
}
