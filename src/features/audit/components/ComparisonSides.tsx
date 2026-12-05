import { Link } from 'react-router-dom';
import { auditPath } from '../auditParams';
import { runReference } from '../model';
import { errorMessage, useFinding, useFindings, usePage } from '../useAudit';
import { AffectedPages, FindingInspection } from './FindingDetail';
import { DetailRow, DetailSection, PageUrl, SeverityPill } from './primitives';
import { InlineError, InlineLoading } from './states';

const LINK = 'text-[12px] font-medium text-[var(--accent)] hover:underline';

type RunRef = { projectId: string; runId: string; role: 'baseline' | 'current' };

/** One run's stored finding, loaded for that run (masked evidence, description, affected pages, recommendation). */
export function FindingSide({ projectId, runId, role, findingId, title }: RunRef & { findingId: string; title: string }) {
  const result = useFinding(projectId, runId, findingId);
  const pageHref = (pageId: string) => auditPath(projectId, 'pages', { runId, pageId });
  const finding = result.data ?? null;
  return (
    <section aria-label={title} className="space-y-4 rounded-[8px] border border-[var(--border)] p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[13px] font-semibold text-[var(--text-primary)]">
          {title} <span className="font-mono font-normal text-[var(--text-secondary)]">{runReference(runId)}</span>
        </h3>
        <Link to={auditPath(projectId, 'issues', { runId, findingId })} className={LINK}>
          Open in the {role} analysis<span className="sr-only">: {title}</span>
        </Link>
      </div>
      {result.isPending ? <InlineLoading label={`Loading the ${role} finding`} />
        : result.isError ? <InlineError message={errorMessage(result.error, 'Could not load the finding.')} onRetry={() => void result.refetch()} />
        : finding ? (
          <FindingInspection finding={finding} pageHref={finding.page ? pageHref(finding.page.id) : null}
            affected={finding.affected_pages > 0
              ? <AffectedPages projectId={projectId} runId={runId} findingId={finding.id} total={finding.affected_pages} pageHref={pageHref} />
              : undefined} />
        ) : <p className="text-[13px] text-[var(--text-secondary)]">This finding is no longer available.</p>}
    </section>
  );
}

const FETCH: Record<string, string> = { fetched: 'Fetched', failed: 'Not fetched' };

/**
 * What the other run stored for the finding's page (same address): fetch result, HTTP status and error code as recorded,
 * so a resolution or a missing reassessment can be checked against the observation itself.
 */
export function PageObservation({ projectId, runId, role, pageId, title }: RunRef & { pageId: string; title: string }) {
  const result = usePage(projectId, runId, pageId);
  const page = result.data ?? null;
  return (
    <DetailSection title={title}>
      {result.isPending ? <InlineLoading label="Loading the page observation" />
        : result.isError ? <InlineError message={errorMessage(result.error, 'Could not load the page.')} onRetry={() => void result.refetch()} />
        : page ? (
          <>
            <dl className="rounded-[8px] border border-[var(--border)] px-3 py-1">
              <DetailRow label="Page"><PageUrl url={page.url} /></DetailRow>
              <DetailRow label="Fetch">{page.fetch_status ? FETCH[page.fetch_status] ?? page.fetch_status : 'Not recorded'}</DetailRow>
              <DetailRow label="HTTP status">{page.http_status ?? 'Not recorded'}</DetailRow>
              {page.fetch_error_code && <DetailRow label="Error code"><span className="font-mono text-[12px]">{page.fetch_error_code}</span></DetailRow>}
            </dl>
            <Link to={auditPath(projectId, 'pages', { runId, pageId })} className={LINK}>Open this page in the {role} analysis</Link>
          </>
        ) : <p className="text-[13px] text-[var(--text-secondary)]">This page is not available in the {role} analysis.</p>}
    </DetailSection>
  );
}

/** Superseded: the availability findings the current run stored for the same page (the different failure). */
export function CurrentFailure({ projectId, runId, pageId }: { projectId: string; runId: string; pageId: string }) {
  const result = useFindings(projectId, runId, { filters: { page_id: pageId, category: ['availability'] }, sort: 'severity', cursor: null });
  return (
    <DetailSection title="Current failure">
      {result.isPending ? <InlineLoading label="Loading the current failure" />
        : result.isError || !result.data ? <InlineError message={errorMessage(result.error, 'Could not load the current failure.')} onRetry={() => void result.refetch()} />
        : result.data.items.length === 0 ? <p className="text-[13px] text-[var(--text-secondary)]">The current analysis stored no availability finding for this page.</p>
        : (
          <ul className="divide-y divide-[var(--border)] rounded-[8px] border border-[var(--border)]" aria-label="Availability findings of the current analysis">
            {result.data.items.map((finding) => (
              <li key={finding.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[13px]">
                <span className="flex items-center gap-2"><SeverityPill severity={finding.severity} />{finding.title}</span>
                <Link to={auditPath(projectId, 'issues', { runId, findingId: finding.id })} className={LINK}>
                  Open<span className="sr-only"> {finding.title} in the current analysis</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
    </DetailSection>
  );
}
