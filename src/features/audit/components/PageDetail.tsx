import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle } from 'lucide-react';
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/src/components/ui/sheet';
import type { FindingFilters } from '@/src/lib/api/auditApi';
import type { AuditPageDetail } from '@/src/lib/api/auditSchemas';
import { cn } from '@/src/lib/utils';
import { flaggedHeadingIndexes, headingOutline } from '../model';
import { useCursorPages } from '../cursorPages';
import { errorMessage, useFinding, useFindings, usePage } from '../useAudit';
import { InlinksList } from './InlinksList';
import { ObservationBadge } from './ObservedValue';
import { ContentSection, FetchSection, IndexabilitySection, LinksSection, MetadataSection, pageState } from './PageSections';
import { LanguageSection, SignalSection, StructuredDataSection } from './PageSignals';
import { AttributionNote, DetailSection, Pager, SeverityPill } from './primitives';
import { InlineError, InlineLoading } from './states';

const LIST_SIZE = 25;

function Headings({ page, flagged }: { page: AuditPageDetail; flagged: Set<number> }) {
  const state = pageState(page, 'headings');
  if (state === 'unavailable' || state === 'not_checked') return <ObservationBadge state={state} />;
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

/** The inspection content for one page, in the plan's order. Lists load on their own and are passed in. Exported for tests. */
export function PageInspection({ page, flagged, findings, siteFindings, inlinks = null }: {
  page: AuditPageDetail; flagged: Set<number>; findings: ReactNode; siteFindings: ReactNode; inlinks?: ReactNode;
}) {
  const h1 = page.h1_count ?? page.headings.filter((heading) => heading.level === 1).length;
  return (
    <>
      <FetchSection page={page} />
      <MetadataSection page={page} />
      <DetailSection title={`Headings (${page.headings.length}) · ${h1} H1`}><Headings page={page} flagged={flagged} /></DetailSection>
      <IndexabilitySection page={page} />
      <LinksSection page={page} inlinks={inlinks} />
      <ContentSection page={page} />
      <LanguageSection page={page} />
      <StructuredDataSection page={page} />
      <DetailSection title={`Findings on this page (${page.findings})`}>{findings}</DetailSection>
      {page.site_findings > 0 && <DetailSection title={`Site-wide findings listing this page (${page.site_findings})`}>{siteFindings}</DetailSection>}
      <SignalSection page={page} />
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

type Props = {
  projectId: string; runId: string; pageId: string; findingHref: (findingId: string) => string; pageHref: (pageId: string) => string; onClose: () => void;
};

export function PageDetail({ projectId, runId, pageId, findingHref, pageHref, onClose }: Props) {
  const result = usePage(projectId, runId, pageId);
  const page = result.data ?? null;
  const flagged = useFlaggedHeadings(projectId, runId, page);
  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent aria-describedby={undefined} className="max-w-2xl">
        <SheetHeader>
          <SheetTitle>{page || result.isPending ? 'Page details' : 'Page not found'}</SheetTitle>
          {page && <p className="mt-1 break-all font-mono text-[12px] text-[var(--text-secondary)]">{page.url}</p>}
        </SheetHeader>
        <SheetBody className="space-y-6">
          {result.isPending ? <InlineLoading label="Loading page" />
            : result.isError ? <InlineError message={errorMessage(result.error, 'Could not load the page.')} onRetry={() => void result.refetch()} />
            : page ? (
              <PageInspection page={page} flagged={flagged}
                inlinks={<InlinksList projectId={projectId} runId={runId} pageId={page.id} pageHref={pageHref} />}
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
