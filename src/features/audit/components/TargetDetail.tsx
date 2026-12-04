import { Link } from 'react-router-dom';
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/src/components/ui/sheet';
import type { LinkTarget } from '@/src/lib/api/auditLinkSchemas';
import { useCursorPages } from '../cursorPages';
import { linkErrorText, RULES_BY_GROUP } from '../linkDetail';
import { linkExplanation, linkOutcome } from '../linkOutcomes';
import { errorMessage } from '../useAudit';
import { useLinkReferrers, useLinkTarget } from '../useLinks';
import { LinkOutcomeBadge } from './LinkOutcomeBadge';
import { DetailRow, DetailSection, PageUrl, Pager } from './primitives';
import { InlineError, InlineLoading } from './states';

const SIZE = 25;
type Hrefs = { pageHref: (pageId: string) => string; rulesHref: (rules: string[]) => string };

function Referrers({ projectId, runId, target, pageHref }: { projectId: string; runId: string; target: LinkTarget; pageHref: Hrefs['pageHref'] }) {
  const pages = useCursorPages(`${runId}:${target.id}:referrers`);
  const result = useLinkReferrers(projectId, runId, target.id, pages.cursor);
  if (result.isPending) return <InlineLoading label="Loading the pages linking to this target" />;
  if (result.isError || !result.data) return <InlineError message={errorMessage(result.error, 'Could not load the referring pages.')} onRetry={() => void result.refetch()} />;
  const data = result.data;
  if (data.total === 0) return <p className="text-[13px] text-[var(--text-secondary)]">No fetched page of this analysis links to it.</p>;
  return (
    <div className="space-y-2">
      <ul className="divide-y divide-[var(--border)] rounded-[8px] border border-[var(--border)]" aria-label="Pages linking to this target">
        {data.items.map((item) => (
          <li key={item.id}>
            <Link to={pageHref(item.id)} className="flex items-start gap-3 px-3 py-2 hover:bg-[var(--surface-subtle)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--accent)]">
              <span className="min-w-0 flex-1">
                <span className="block break-all font-mono text-[12px] text-[var(--text-primary)]">{item.url}</span>
                {item.title && <span className="block truncate text-[12px] text-[var(--text-secondary)]">{item.title}</span>}
              </span>
              <span className="shrink-0 text-[12px] tabular-nums text-[var(--text-secondary)]">{item.occurrences} {item.occurrences === 1 ? 'link' : 'links'}</span>
            </Link>
          </li>
        ))}
      </ul>
      <Pager label="Pages linking to this target" pageNumber={pages.pageNumber} pageSize={SIZE} total={data.total} hasMore={data.hasMore}
        snapshot={data.snapshot} onPrevious={pages.previous} onNext={() => data.nextCursor && pages.next(data.nextCursor)} />
    </div>
  );
}

/** What was observed for one target. Exported for tests. */
export function TargetInspection({ target, rulesHref }: { target: LinkTarget; rulesHref: Hrefs['rulesHref'] }) {
  const copy = linkOutcome(target.outcome);
  const error = linkErrorText(target.error_code);
  const rules = RULES_BY_GROUP[copy.group];
  return (
    <>
      <DetailSection title="Outcome">
        <p className="flex flex-wrap items-center gap-2"><LinkOutcomeBadge outcome={target.outcome} requests={target.requests} /></p>
        <p className="text-[13px] text-[var(--text-primary)]">{linkExplanation(target.outcome, target.requests)}</p>
        {error && <p className="text-[13px] text-[var(--text-secondary)]">{error} <span className="font-mono text-[12px]">({target.error_code})</span></p>}
        <p className="text-[12px] text-[var(--text-secondary)]">
          A link is called broken only after two 404 or 410 answers at least 30 seconds apart. 401, 403, 429, server errors and timeouts are never called broken.
        </p>
      </DetailSection>
      <DetailSection title="Observed">
        <dl>
          <DetailRow label="Target"><PageUrl url={target.url} /></DetailRow>
          <DetailRow label="HTTP status">{target.http_status ?? 'Not reported'}</DetailRow>
          <DetailRow label="Final address">{target.final_url ? <PageUrl url={target.final_url} /> : 'Not reported'}</DetailRow>
          {target.broken_via_redirect !== null && <DetailRow label="Broken after a redirect">{target.broken_via_redirect ? 'Yes' : 'No'}</DetailRow>}
          <DetailRow label="Request attempts">{target.requests}</DetailRow>
          <DetailRow label="Observations">{target.observations}</DetailRow>
        </dl>
      </DetailSection>
      {rules && (
        <DetailSection title="Related findings">
          <Link to={rulesHref(rules)} className="text-[13px] font-medium text-[var(--accent)] hover:underline">View website issues of this kind</Link>
        </DetailSection>
      )}
    </>
  );
}

type Props = Hrefs & { projectId: string; runId: string; targetId: number; onClose: () => void };

export function TargetDetail({ projectId, runId, targetId, pageHref, rulesHref, onClose }: Props) {
  const result = useLinkTarget(projectId, runId, targetId);
  const target = result.data ?? null;
  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent aria-describedby={undefined} className="max-w-2xl">
        <SheetHeader>
          <SheetTitle>{target || result.isPending ? 'Link target' : 'Link target not found'}</SheetTitle>
          {target && <p className="mt-1 break-all font-mono text-[12px] text-[var(--text-secondary)]">{target.url}</p>}
        </SheetHeader>
        <SheetBody className="space-y-6">
          {result.isPending ? <InlineLoading label="Loading link target" />
            : result.isError ? <InlineError message={errorMessage(result.error, 'Could not load the link target.')} onRetry={() => void result.refetch()} />
            : target ? (
              <>
                <TargetInspection target={target} rulesHref={rulesHref} />
                <DetailSection title={`Pages linking to it (${target.referring_pages})`}>
                  <Referrers projectId={projectId} runId={runId} target={target} pageHref={pageHref} />
                </DetailSection>
              </>
            )
            : <p className="text-[13px] text-[var(--text-secondary)]">This link target is not part of the analysis being viewed.</p>}
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}
