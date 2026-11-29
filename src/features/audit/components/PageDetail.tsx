import { Link } from 'react-router-dom';
import { AlertTriangle } from 'lucide-react';
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/src/components/ui/sheet';
import type { AuditFinding, AuditPage } from '@/src/lib/api/auditApi';
import { cn, formatDateTime } from '@/src/lib/utils';
import { characterCount, compareFindings, flaggedHeadingIndexes, headingOutline, runReference } from '../model';
import { DetailRow, DetailSection, PageUrl, SeverityPill } from './primitives';

type Props = {
  page: AuditPage | null;
  findings: AuditFinding[];
  findingHref: (findingId: string) => string;
  onClose: () => void;
};

function TextWithCount({ value }: { value: string | null }) {
  const count = characterCount(value);
  if (value === null) return <span className="text-[var(--text-muted)]">Not found</span>;
  return (
    <span>
      <span className="break-words">{value}</span>
      <span className="ml-2 whitespace-nowrap text-[12px] text-[var(--text-muted)]">{count} characters</span>
    </span>
  );
}

function Headings({ page, findings }: { page: AuditPage; findings: AuditFinding[] }) {
  const outline = headingOutline(page.headings);
  const flagged = flaggedHeadingIndexes(page.headings, findings);
  if (outline.length === 0) {
    return <p className="text-[13px] text-[var(--text-secondary)]">No headings were found in the main content.</p>;
  }
  return (
    <ol className="space-y-1" aria-label="Heading outline in document order">
      {outline.map((node) => (
        <li key={node.index} style={{ paddingLeft: `${node.depth * 16}px` }}
          className={cn('flex items-start gap-2 text-[13px]', flagged.has(node.index) && 'rounded-[4px] bg-[var(--medium-soft)]')}>
          <span className="mt-0.5 w-7 shrink-0 font-mono text-[11px] text-[var(--text-muted)]">H{node.level}</span>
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

/** The inspection content for one page. Rendered inside the page drawer; exported for tests. */
export function PageInspection({ page, findings, findingHref }: Omit<Props, 'page' | 'onClose'> & { page: AuditPage }) {
  const pageFindings = findings.filter((finding) => finding.pageId === page.id).sort((a, b) => compareFindings(a, b));
  return (
    <>
      <DetailSection title="General">
        <dl>
          <DetailRow label="Requested URL"><PageUrl url={page.url} /></DetailRow>
          <DetailRow label="Final URL">{page.finalUrl ? <PageUrl url={page.finalUrl} /> : 'Not reported'}</DetailRow>
          <DetailRow label="HTTP status">{page.httpStatus ?? 'Not reported'}</DetailRow>
          <DetailRow label="Fetched">{formatDateTime(page.fetchedAt)}</DetailRow>
          <DetailRow label="Analysis run"><span className="font-mono text-[12px]">{runReference(page.runId)}</span></DetailRow>
        </dl>
      </DetailSection>
      <DetailSection title="Metadata">
        <dl>
          <DetailRow label="Title"><TextWithCount value={page.title} /></DetailRow>
          <DetailRow label="Meta description"><TextWithCount value={page.metaDescription} /></DetailRow>
        </dl>
      </DetailSection>
      <DetailSection title={`Headings (${page.headings.length})`}>
        <Headings page={page} findings={pageFindings} />
      </DetailSection>
      <DetailSection title="Content and linking">
        <dl>
          <DetailRow label="Words in main content">{page.wordCount}</DetailRow>
          <DetailRow label="Internal links">{page.internalLinkCount}</DetailRow>
          <DetailRow label="External links">{page.externalLinkCount}</DetailRow>
        </dl>
        <p className="text-[11px] text-[var(--text-muted)]">Only link counts are stored. Individual link URLs are not kept.</p>
      </DetailSection>
      <DetailSection title={`Findings on this page (${pageFindings.length})`}>
        {pageFindings.length === 0 ? (
          <p className="text-[13px] text-[var(--text-secondary)]">No issues were detected on this page by the implemented checks.</p>
        ) : (
          <ul className="divide-y divide-[var(--border)] rounded-[8px] border border-[var(--border)]">
            {pageFindings.map((finding) => (
              <li key={finding.id}>
                <Link to={findingHref(finding.id)} className="flex items-center gap-2 px-3 py-2 text-[13px] hover:bg-[var(--surface-subtle)]">
                  <SeverityPill severity={finding.severity} />
                  <span className="min-w-0 truncate text-[var(--text-primary)]">{finding.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </DetailSection>
    </>
  );
}

export function PageDetail({ page, findings, findingHref, onClose }: Props) {
  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent aria-describedby={undefined}>
        <SheetHeader>
          <SheetTitle>{page ? 'Page details' : 'Page not found'}</SheetTitle>
          {page && <p className="mt-1 break-all font-mono text-[12px] text-[var(--text-secondary)]">{page.url}</p>}
        </SheetHeader>
        <SheetBody className="space-y-6">
          {page
            ? <PageInspection page={page} findings={findings} findingHref={findingHref} />
            : <p className="text-[13px] text-[var(--text-secondary)]">This page is not part of the analysis being viewed.</p>}
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}
