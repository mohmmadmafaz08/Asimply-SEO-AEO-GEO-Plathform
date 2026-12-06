import { formatDateTime } from '@/src/lib/utils';
import { errorMessage } from '@/src/features/audit/useAudit';
import { DetailSection } from '@/src/features/audit/components/primitives';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { formatRange } from '../dateRange';
import { formatCount, formatPosition, SIGNAL_LABELS } from '../format';
import { useSeoQuery } from '../useSeo';
import type { SeoView } from '../view';
import { CoverageNote, IntentBadge, MeasuredLabel } from '../components/primitives';
import { SaveKeywordButton } from '../components/SaveKeywordButton';
import { DetailSheet, MetricGrid, NoScopeNote, RecommendationRefs } from './shared';

/** One Search Console query (web search, selected range): metrics, landing pages, inferred intent and related opportunities. */
export function QueryDetail({ view }: { view: SeoView }) {
  const hash = view.search.query;
  const scope = view.webScope;
  const result = useSeoQuery(view.projectId, scope, hash);
  const close = () => view.update({ query: null });
  const data = result.data ?? null;
  return (
    <DetailSheet open={hash !== null} onClose={close} title={data ? data.query : result.isPending && scope ? 'Query' : 'Query not found'}
      subtitle={scope && <>{formatRange(scope.range.start, scope.range.end)} · Web search · <MeasuredLabel /></>}>
      {!scope ? <NoScopeNote />
        : result.isPending ? <InlineLoading label="Loading query" />
        : result.isError ? <InlineError message={errorMessage(result.error, 'Could not load the query.')} onRetry={() => void result.refetch()} />
        : !data ? <p className="text-[13px] text-[var(--text-secondary)]">This query is not part of this project's Search Console data.</p>
        : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[12px] text-[var(--text-secondary)]">
                {data.current ? `Seen on ${data.series.length} of ${data.coverage.days_fetched} collected days.` : 'No impressions in this range.'}
              </p>
              <SaveKeywordButton view={view} keyword={data.query} source="search_console" savedId={data.saved?.id ?? null} />
            </div>
            <MetricGrid current={data.current} previous={data.previous} />
            <CoverageNote coverage={data.coverage} />
            <DetailSection title={`Landing pages (${data.pages.length})`}>
              {data.pages.length === 0 ? <p className="text-[13px] text-[var(--text-secondary)]">No page data for this query in this range.</p> : (
                <ul className="divide-y divide-[var(--border)] rounded-[8px] border border-[var(--border)]">
                  {data.pages.map((page) => (
                    <li key={page.page_key}>
                      <button type="button" onClick={() => view.update({ query: null, page: page.page_key })}
                        className="block w-full space-y-0.5 px-3 py-2 text-left hover:bg-[var(--surface-subtle)]">
                        <span className="block break-all font-mono text-[12px] text-[var(--text-primary)]">{page.url}</span>
                        <span className="block text-[12px] text-[var(--text-secondary)]">
                          {formatCount(page.current.clicks)} clicks · {formatCount(page.current.impressions)} impressions · position {formatPosition(page.current.position)}
                          {page.audit_page ? ` · audited${page.audit_page.title ? `: ${page.audit_page.title}` : ''}` : ' · not in the latest audit'}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <CoverageNote coverage={data.pages_coverage} label="Page-level data" />
              {data.pages.length > 1 && (
                <p className="text-[12px] text-[var(--text-secondary)]">More than one page appears for this query. That can be normal; check whether the pages compete for the same intent.</p>
              )}
            </DetailSection>
            <DetailSection title="Intent (inferred)">
              {data.intent ? (
                <div className="space-y-2 text-[13px]">
                  <IntentBadge intent={data.intent.intent} signals={data.intent.signals} />
                  {data.intent.signals.length > 0 ? (
                    <ul className="list-disc space-y-0.5 pl-5 text-[12px] text-[var(--text-secondary)]">
                      {data.intent.signals.map((signal) => (
                        <li key={`${signal.kind}:${signal.value}`}>{SIGNAL_LABELS[signal.kind] ?? signal.kind}: “{signal.value}”{signal.suggests && ` suggests ${signal.suggests}`}</li>
                      ))}
                    </ul>
                  ) : <p className="text-[12px] text-[var(--text-secondary)]">No wording signal matched, so the intent is unknown.</p>}
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    Classified by rules ({data.intent.classifier_version}) on {formatDateTime(data.intent.classified_at)}. Google does not report intent.
                  </p>
                </div>
              ) : <p className="text-[13px] text-[var(--text-secondary)]">Not classified yet. Intent is assigned when insights are refreshed.</p>}
            </DetailSection>
            <DetailSection title="Opportunities for this query">
              <RecommendationRefs items={data.recommendations} onOpen={(id) => view.update({ query: null, rec: id })}
                empty="No open opportunity mentions this query." />
            </DetailSection>
          </>
        )}
    </DetailSheet>
  );
}
