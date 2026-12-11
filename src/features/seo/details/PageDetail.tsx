import { Link } from 'react-router-dom';
import type { SeoPageDetail } from '@/src/lib/api/seoSchemas';
import { auditPath } from '@/src/features/audit/auditParams';
import { errorMessage } from '@/src/features/audit/useAudit';
import { DetailRow, DetailSection, PageUrl } from '@/src/features/audit/components/primitives';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { formatRange } from '../dateRange';
import { formatCount, formatPosition, RELEVANCE_LABELS, SOURCE_LABELS } from '../format';
import { useSeoPage } from '../useSeo';
import { listScope, searchDataReason, type SeoView } from '../view';
import { CoverageNote, MeasuredLabel } from '../components/primitives';
import { OptimizePanel } from '@/src/features/ai/optimize/OptimizePanel';
import { GoogleIndexing } from './GoogleIndexing';
import { DetailSheet, MetricGrid, RecommendationRefs } from './shared';

const notReported = (value: string | number | null | undefined) => (value === null || value === undefined || value === '' ? 'Not reported' : String(value));

function AuditSection({ projectId, audit }: { projectId: string; audit: NonNullable<SeoPageDetail['audit']> }) {
  const headings = (audit.headings ?? []).slice(0, 20);
  return (
    <DetailSection title="Website Audit (latest analysis)">
      <dl>
        <DetailRow label="Title">{notReported(audit.title)}</DetailRow>
        <DetailRow label="Meta description">{notReported(audit.meta_description)}</DetailRow>
        <DetailRow label="HTTP status">{audit.fetch_status === 'failed' ? 'Not fetched' : notReported(audit.http_status)}</DetailRow>
        <DetailRow label="Indexability">{notReported(audit.indexability)}{audit.indexability_reasons?.length ? ` (${audit.indexability_reasons.join(', ')})` : ''}</DetailRow>
        <DetailRow label="Canonical">{notReported(audit.canonical_kind)}</DetailRow>
        <DetailRow label="H1 count · words">{notReported(audit.h1_count)} · {notReported(audit.word_count)}</DetailRow>
      </dl>
      {headings.length > 0 && (
        <ol className="space-y-0.5" aria-label="Heading outline">
          {headings.map((heading, index) => (
            <li key={index} className="flex gap-2 text-[12px]" style={{ paddingLeft: `${Math.max(0, heading.level - 1) * 12}px` }}>
              <span className="w-6 shrink-0 font-mono text-[11px] text-[var(--text-secondary)]">H{heading.level}</span>
              <span className="min-w-0 break-words text-[var(--text-primary)]">{heading.text}</span>
            </li>
          ))}
        </ol>
      )}
      <p className="text-[12px] font-medium text-[var(--text-primary)]">Findings ({audit.findings.length})</p>
      {audit.findings.length === 0 ? <p className="text-[13px] text-[var(--text-secondary)]">The implemented checks found no issues on this page.</p> : (
        <ul className="list-disc space-y-0.5 pl-5 text-[13px] text-[var(--text-primary)]">
          {audit.findings.map((finding) => <li key={finding.id}>{finding.title} <span className="text-[12px] text-[var(--text-secondary)]">({finding.severity})</span></li>)}
        </ul>
      )}
      {audit.candidates.length > 0 && (
        <p className="text-[12px] text-[var(--text-secondary)]">
          Content candidates: {audit.candidates.map((candidate) => `${candidate.phrase} (${RELEVANCE_LABELS[candidate.relevance as keyof typeof RELEVANCE_LABELS] ?? candidate.relevance})`).join(', ')}
        </p>
      )}
      <Link to={auditPath(projectId, 'pages', { runId: audit.run_id, pageId: audit.page_id })} className="text-[12px] font-medium text-[var(--accent)] hover:underline">
        Open in Website Audit
      </Link>
    </DetailSection>
  );
}

/** One page: Search Console metrics and top queries (when collected) next to what the latest audit found. */
export function PageDetail({ view }: { view: SeoView }) {
  const pageKey = view.search.page;
  const scope = listScope(view);
  const result = useSeoPage(view.projectId, scope, pageKey);
  const data = result.data ?? null;
  const reason = searchDataReason(view);
  return (
    <DetailSheet open={pageKey !== null} onClose={() => view.update({ page: null })} title={data || result.isPending ? 'Page' : 'Page not found'}>
      {result.isPending ? <InlineLoading label="Loading page" />
        : result.isError ? <InlineError message={errorMessage(result.error, 'Could not load the page.')} onRetry={() => void result.refetch()} />
        : !data ? <p className="text-[13px] text-[var(--text-secondary)]">This page is not part of this project's Search Console data or latest audit.</p>
        : (
          <>
            <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--text-secondary)]">
              <PageUrl url={data.url} /><span>· {SOURCE_LABELS[data.source]}</span>
            </div>
            <DetailSection title="Search Console">
              {reason ? <p className="text-[13px] text-[var(--text-secondary)]">{reason}</p> : (
                <div className="space-y-3">
                  <p className="text-[12px] text-[var(--text-secondary)]">{formatRange(scope.range.start, scope.range.end)} · Web search · <MeasuredLabel /></p>
                  {data.current ? <MetricGrid current={data.current} previous={data.previous} />
                    : <p className="text-[13px] text-[var(--text-secondary)]">No impressions for this page in this range.</p>}
                  <CoverageNote coverage={data.coverage} />
                  {data.queries.length > 0 && (
                    <ul className="divide-y divide-[var(--border)] rounded-[8px] border border-[var(--border)]" aria-label="Top queries for this page">
                      {data.queries.map((query) => (
                        <li key={query.key_hash}>
                          <button type="button" onClick={() => view.update({ page: null, query: query.key_hash })}
                            className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left text-[13px] hover:bg-[var(--surface-subtle)]">
                            <span className="text-[var(--text-primary)]">{query.query}</span>
                            <span className="text-[12px] tabular-nums text-[var(--text-secondary)]">
                              {formatCount(query.current.clicks)} clicks · {formatCount(query.current.impressions)} impr. · pos. {formatPosition(query.current.position)}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </DetailSection>
            <GoogleIndexing view={view} pageKey={data.page_key} inspection={data.inspection} />
            {data.audit ? <AuditSection projectId={view.projectId} audit={data.audit} />
              : <DetailSection title="Website Audit"><p className="text-[13px] text-[var(--text-secondary)]">This URL is not in the latest Website Audit (or no audit has completed).</p></DetailSection>}
            {data.audit ? <OptimizePanel projectId={view.projectId} pageKey={data.page_key} canEdit={view.canEdit} />
              : <DetailSection title="AI On-Page Optimizer"><p className="text-[13px] text-[var(--text-secondary)]">AI suggestions need this page in the latest Website Audit.</p></DetailSection>}
            <DetailSection title="Opportunities for this page">
              <RecommendationRefs items={data.recommendations} onOpen={(id) => view.update({ page: null, rec: id })} empty="No open opportunity mentions this page." />
            </DetailSection>
          </>
        )}
    </DetailSheet>
  );
}
