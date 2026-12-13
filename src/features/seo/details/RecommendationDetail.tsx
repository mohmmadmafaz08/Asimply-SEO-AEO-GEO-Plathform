import { Link } from 'react-router-dom';
import { Button } from '@/src/components/ui/button';
import { formatDateTime } from '@/src/lib/utils';
import { auditPath } from '@/src/features/audit/auditParams';
import { errorMessage } from '@/src/features/audit/useAudit';
import { DetailRow, DetailSection } from '@/src/features/audit/components/primitives';
import { InlineError, InlineLoading } from '@/src/features/audit/components/states';
import { formatRange } from '../dateRange';
import { EFFORT_LABELS, EVIDENCE_SOURCE_LABELS, RECOMMENDATION_LABELS } from '../format';
import type { RecommendationType } from '@/src/lib/api/seoSchemas';
import { useSeoRecommendation } from '../useSeo';
import type { SeoView } from '../view';
import { PriorityPill } from '../components/primitives';
import { evidenceRows } from './evidence';
import { DetailSheet } from './shared';
import { useCreateTask } from '@/src/features/ai/useAi';
import { projectPath } from '@/src/features/workspace/sections';
import { RecommendationTaskEntry, recommendationSupportsTask } from '@/src/features/wordpress/TaskEntry';

/** Adds the opportunity to the Action Plan (once; a second click finds the open task). Nothing is applied to the site. */
function AddToPlan({ projectId, recommendationId }: { projectId: string; recommendationId: string }) {
  const add = useCreateTask(projectId);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button loading={add.isPending} disabled={add.isSuccess} onClick={() => add.mutate({ type: 'recommendation', id: recommendationId })}>
        {add.isSuccess ? (add.data.created ? 'Added to the Action Plan' : 'Already in the Action Plan') : add.isPending ? 'Adding…' : 'Add to Action Plan'}
      </Button>
      {add.isSuccess && <Link to={projectPath(projectId, 'action-plan')} className="text-accent hover:underline">Open the Action Plan</Link>}
      {add.isError && <span role="alert" className="text-critical">{errorMessage(add.error, 'Could not add the task.')}</span>}
    </span>
  );
}

/** One recommendation with everything it is based on: evidence, sources, period, priority basis and limitations. */
export function RecommendationDetail({ view }: { view: SeoView }) {
  const id = view.search.rec;
  const result = useSeoRecommendation(view.projectId, id);
  const item = result.data ?? null;
  return (
    <DetailSheet open={id !== null} onClose={() => view.update({ rec: null })}
      title={item ? item.title : result.isPending ? 'Opportunity' : 'Opportunity not found'}
      subtitle={item && <span className="inline-flex flex-wrap items-center gap-3"><PriorityPill priority={item.priority} />{RECOMMENDATION_LABELS[item.type]}
        {item.status === 'no_longer_detected' && <span>· No longer detected</span>}</span>}>
      {result.isPending ? <InlineLoading label="Loading opportunity" />
        : result.isError ? <InlineError message={errorMessage(result.error, 'Could not load the opportunity.')} onRetry={() => void result.refetch()} />
        : !item ? <p className="text-sm text-secondary">This opportunity does not exist for this project, or it was removed when the data changed.</p>
        : (
          <>
            <DetailSection title="Why">
              <p className="text-sm text-primary">{item.explanation}</p>
            </DetailSection>
            <DetailSection title="Suggested next step">
              <p className="text-sm text-primary">{item.next_action}</p>
              <p className="text-xs text-secondary">Review the suggestion before changing the site. No change is applied automatically.</p>
            </DetailSection>
            {(item.effort || item.validation) && (
              <DetailSection title="Effort and validation">
                <dl>
                  {item.effort && <DetailRow label="Estimated effort">{EFFORT_LABELS[item.effort]} (the size of the change, not a time estimate)</DetailRow>}
                  {item.validation && <DetailRow label="How to validate">{item.validation}</DetailRow>}
                </dl>
              </DetailSection>
            )}
            {item.related.length > 0 && (
              <DetailSection title="Related">
                <ul className="space-y-1 text-sm text-primary">
                  {item.related.map((related) => (
                    <li key={`${related.type}:${related.title}`}>
                      {related.title}{' '}
                      <span className="text-xs text-secondary">
                        ({RECOMMENDATION_LABELS[related.type as RecommendationType] ?? related.type} · {related.relation === 'merged'
                          ? 'merged into this item' : 'same page'})
                      </span>
                    </li>
                  ))}
                </ul>
              </DetailSection>
            )}
            {view.canEdit && item.status === 'open' && recommendationSupportsTask(item) && (
              <DetailSection title="WordPress">
                <RecommendationTaskEntry projectId={view.projectId} recommendationId={item.id} />
              </DetailSection>
            )}
            <DetailSection title="Evidence">
              <dl>{evidenceRows(item.evidence).map((row) => <DetailRow key={row.key} label={row.label}>{row.value}</DetailRow>)}</dl>
            </DetailSection>
            <DetailSection title="Basis">
              <dl>
                <DetailRow label="Sources">{item.sources.map((source) => EVIDENCE_SOURCE_LABELS[source]).join(', ')}</DetailRow>
                <DetailRow label="Period">{item.period_start && item.period_end ? formatRange(item.period_start, item.period_end) : 'Not period-based'}</DetailRow>
                {item.compare_start && item.compare_end && <DetailRow label="Compared with">{formatRange(item.compare_start, item.compare_end)}</DetailRow>}
                <DetailRow label="Priority basis">{item.priority_basis}</DetailRow>
                {item.subject_query && <DetailRow label="Query">{item.subject_query}</DetailRow>}
                {item.subject_topic && <DetailRow label="Topic">{item.subject_topic}</DetailRow>}
                {item.subject_page && <DetailRow label="Page"><span className="break-all font-mono text-xs">{item.subject_page}</span></DetailRow>}
                <DetailRow label="First detected">{formatDateTime(item.first_detected_at)}</DetailRow>
                <DetailRow label="Last detected">{formatDateTime(item.last_detected_at)}</DetailRow>
                <DetailRow label="Rule engine">{item.engine_version}</DetailRow>
                <DetailRow label="Stable ID"><span className="break-all font-mono text-2xs">{item.fingerprint}</span></DetailRow>
              </dl>
            </DetailSection>
            {item.limitations.length > 0 && (
              <DetailSection title="Limitations">
                <ul className="list-disc space-y-1 pl-5 text-sm text-secondary">{item.limitations.map((text) => <li key={text}>{text}</li>)}</ul>
              </DetailSection>
            )}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm font-medium">
              {view.canEdit && item.status === 'open' && <AddToPlan projectId={view.projectId} recommendationId={item.id} />}
              {item.page_key && (
                <button type="button" className="rounded-sm text-accent hover:underline" onClick={() => view.update({ rec: null, page: item.page_key })}>Inspect the page</button>
              )}
              {item.audit_page_id && view.status.insights?.audit_run_id && (
                <Link className="text-accent hover:underline"
                  to={auditPath(view.projectId, 'pages', { runId: view.status.insights.audit_run_id, pageId: item.audit_page_id })}>
                  Open in Website Audit
                </Link>
              )}
            </div>
          </>
        )}
    </DetailSheet>
  );
}
