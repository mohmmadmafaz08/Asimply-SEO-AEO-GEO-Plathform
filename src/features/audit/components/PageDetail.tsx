import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle } from 'lucide-react';
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/src/components/ui/sheet';
import type { FindingFilters } from '@/src/lib/api/auditApi';
import type { AuditPageDetail } from '@/src/lib/api/auditSchemas';
import { cn, formatDateTime } from '@/src/lib/utils';
import { characterCount, flaggedHeadingIndexes, headingOutline } from '../model';
import { useCursorPages } from '../cursorPages';
import { errorMessage, useFinding, useFindings, usePage } from '../useAudit';
import { AttributionNote, DetailRow, DetailSection, PageUrl, Pager, SeverityPill } from './primitives';
import { InlineError, InlineLoading } from './states';

const LIST_SIZE = 25;

/** Whether a signal family was observed. Homepage (M2) pages predate signal tracking: their values are measured. */
function collected(page: AuditPageDetail, family: string): boolean {
  if (page.fetch_status === 'failed') return false;
  return page.signal_status === null || page.signal_status[family] === 'collected' || page.signal_status[family] === 'truncated';
}

function TextWithCount({ value, observed }: { value: string | null; observed: boolean }) {
  if (!observed) return <span className="text-[var(--text-secondary)]">Not collected</span>;
  if (value === null) return <span className="text-[var(--text-secondary)]">Not found</span>;
  return (
    <span>
      <span className="break-words">{value}</span>
      <span className="ml-2 whitespace-nowrap text-[12px] text-[var(--text-secondary)]">{characterCount(value)} characters</span>
    </span>
  );
}

function Measured({ value, observed }: { value: number; observed: boolean }) {
  return observed ? <>{value}</> : <span className="text-[var(--text-secondary)]">Not measured</span>;
}

function Headings({ page, flagged }: { page: AuditPageDetail; flagged: Set<number> }) {
  if (!collected(page, 'headings')) return <p className="text-[13px] text-[var(--text-secondary)]">Headings were not collected for this page.</p>;
  const outline = headingOutline(page.headings);
  if (outline.length === 0) return <p className="text-[13px] text-[var(--text-secondary)]">No headings were found in the main content.</p>;
  return (
    <ol className="space-y-1" aria-label="Heading outline in document order">
      {outline.map((node) => (
        <li key={node.index} style={{ paddingLeft: `${node.depth * 16}px` }}
          className={cn('flex items-start gap-2 text-[13px]', flagged.has(node.index) && 'rounded-[4px] bg-[var(--medium-soft)]')}>
          <span className="mt-0.5 w-7 shrink-0 font-mono text-[11px] text-[var(--text-secondary)]">H{node.level}</span>
          <span className="min-w-0 break-words text-[var(--text-primary)]">{node.text}</span>
          {flagged.has(node.index) && (
            <span className="ml-auto flex shrink-0 items-center gap-1 text-[11px] text-[var(--text-primary)]">
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />Skipped level
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

/** The inspection content for one page. Finding lists are passed in (they load on their own). Exported for tests. */
export function PageInspection({ page, flagged, findings, siteFindings }: {
  page: AuditPageDetail; flagged: Set<number>; findings: ReactNode; siteFindings: ReactNode;
}) {
  const words = collected(page, 'content') && (page.signal_status === null || page.word_count_source === 'html');
  return (
    <>
      <DetailSection title="General">
        <dl>
          <DetailRow label="Requested URL"><PageUrl url={page.url} /></DetailRow>
          <DetailRow label="Final URL">{page.final_url ? <PageUrl url={page.final_url} /> : 'Not reported'}</DetailRow>
          <DetailRow label="HTTP status">{page.fetch_status === 'failed' ? `Not fetched (${page.fetch_error_code ?? 'error'})` : page.http_status ?? 'Not reported'}</DetailRow>
          <DetailRow label="Fetched">{formatDateTime(page.fetched_at)}</DetailRow>
        </dl>
      </DetailSection>
      <DetailSection title="Metadata">
        <dl>
          <DetailRow label="Title"><TextWithCount value={page.title} observed={collected(page, 'rendered_head')} /></DetailRow>
          <DetailRow label="Meta description"><TextWithCount value={page.meta_description} observed={collected(page, 'rendered_head')} /></DetailRow>
        </dl>
      </DetailSection>
      <DetailSection title={`Headings (${page.headings.length})`}><Headings page={page} flagged={flagged} /></DetailSection>
      <DetailSection title="Content and linking">
        <dl>
          <DetailRow label="Words in main content"><Measured value={page.word_count} observed={words} /></DetailRow>
          <DetailRow label="Internal links"><Measured value={page.internal_link_count} observed={collected(page, 'links')} /></DetailRow>
          <DetailRow label="External links"><Measured value={page.external_link_count} observed={collected(page, 'links')} /></DetailRow>
        </dl>
        <p className="text-[11px] text-[var(--text-secondary)]">
          Internal link targets are stored for link checks; individual link URLs are not shown here, only their counts.
        </p>
      </DetailSection>
      <DetailSection title={`Findings on this page (${page.findings})`}>{findings}</DetailSection>
      {page.site_findings > 0 && <DetailSection title={`Site-wide findings listing this page (${page.site_findings})`}>{siteFindings}</DetailSection>}
    </>
  );
}

/** A paginated list of findings (this page's own, or site-wide ones that list it). */
function FindingList({ projectId, runId, filters, empty, findingHref }: {
  projectId: string; runId: string; filters: FindingFilters; empty: string; findingHref: (id: string) => string;
}) {
  const pages = useCursorPages(JSON.stringify([runId, filters]));
  const result = useFindings(projectId, runId, { filters, sort: 'severity', cursor: pages.cursor, limit: LIST_SIZE });
  if (result.isPending) return <InlineLoading label="Loading findings" />;
  if (result.isError || !result.data) return <InlineError message={errorMessage(result.error, 'Could not load findings.')} onRetry={() => void result.refetch()} />;
  const data = result.data;
  if (data.total === 0) return <p className="text-[13px] text-[var(--text-secondary)]">{empty}</p>;
  return (
    <div className="space-y-2">
      <ul className="divide-y divide-[var(--border)] rounded-[8px] border border-[var(--border)]">
        {data.items.map((finding) => (
          <li key={finding.id}>
            <Link to={findingHref(finding.id)} className="flex items-center gap-2 px-3 py-2 text-[13px] hover:bg-[var(--surface-subtle)]">
              <SeverityPill severity={finding.severity} />
              <span className="min-w-0 truncate text-[var(--text-primary)]">{finding.title}</span>
              <AttributionNote attribution={finding.attribution} />
            </Link>
          </li>
        ))}
      </ul>
      <Pager label="Findings pages" pageNumber={pages.pageNumber} pageSize={LIST_SIZE} total={data.total} hasMore={data.hasMore}
        snapshot={data.snapshot} onPrevious={pages.previous} onNext={() => data.nextCursor && pages.next(data.nextCursor)} />
    </div>
  );
}

/** The skipped heading named by this page's headings.level_skipped finding, if any (its evidence). */
function useFlaggedHeadings(projectId: string, runId: string, page: AuditPageDetail | null): Set<number> {
  const skipped = useFindings(projectId, page ? runId : null, {
    filters: { page_id: page?.id, rule: ['headings.level_skipped'] }, sort: 'severity', cursor: null, limit: 1,
  });
  const findingId = page && skipped.data?.items[0]?.id ? skipped.data.items[0].id : null;
  const detail = useFinding(projectId, runId, findingId);
  return page && detail.data ? flaggedHeadingIndexes(page.headings, [detail.data.evidence]) : new Set();
}

type Props = { projectId: string; runId: string; pageId: string; findingHref: (findingId: string) => string; onClose: () => void };

export function PageDetail({ projectId, runId, pageId, findingHref, onClose }: Props) {
  const result = usePage(projectId, runId, pageId);
  const page = result.data ?? null;
  const flagged = useFlaggedHeadings(projectId, runId, page);
  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent aria-describedby={undefined}>
        <SheetHeader>
          <SheetTitle>{page || result.isPending ? 'Page details' : 'Page not found'}</SheetTitle>
          {page && <p className="mt-1 break-all font-mono text-[12px] text-[var(--text-secondary)]">{page.url}</p>}
        </SheetHeader>
        <SheetBody className="space-y-6">
          {result.isPending ? <InlineLoading label="Loading page" />
            : result.isError ? <InlineError message={errorMessage(result.error, 'Could not load the page.')} onRetry={() => void result.refetch()} />
            : page ? (
              <PageInspection page={page} flagged={flagged}
                findings={<FindingList projectId={projectId} runId={runId} filters={{ page_id: page.id }} findingHref={findingHref}
                  empty="No issues were detected on this page by the implemented checks." />}
                siteFindings={<FindingList projectId={projectId} runId={runId} filters={{ affects_page_id: page.id }} findingHref={findingHref}
                  empty="No site-wide findings list this page." />} />
            )
            : <p className="text-[13px] text-[var(--text-secondary)]">This page is not part of the analysis being viewed.</p>}
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}
