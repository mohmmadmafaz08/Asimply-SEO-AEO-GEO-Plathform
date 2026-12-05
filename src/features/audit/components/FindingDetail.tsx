import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/src/components/ui/sheet';
import type { AuditFindingDetail } from '@/src/lib/api/auditSchemas';
import { formatDateTime } from '@/src/lib/utils';
import { EVIDENCE_LABELS as LEVELS } from '../evidenceLevels';
import { ATTRIBUTION_LABELS, CATEGORY_LABELS } from '../model';
import { ruleName, whyItMatters } from '../ruleCatalog';
import { useCursorPages } from '../cursorPages';
import { errorMessage, useFinding, useFindingPages } from '../useAudit';
import { EvidenceLevelBadge } from './EvidenceLevelBadge';
import { DetailRow, DetailSection, PageUrl, Pager, SeverityPill } from './primitives';
import { InlineError, InlineLoading } from './states';

const EVIDENCE_LABELS: Record<string, string> = {
  http_status: 'HTTP status',
  length: 'Length (characters)',
  title: 'Observed title',
  h1_count: 'Number of H1 headings',
  from_level: 'Previous heading level',
  to_level: 'Next heading level',
  heading: 'Heading text',
  word_count: 'Word count',
};
/** Nested evidence is shown as text, capped so a large record cannot flood the panel. */
const MAX_EVIDENCE_TEXT = 2000;

function evidenceLabel(key: string): string {
  return EVIDENCE_LABELS[key] ?? key.replace(/_/g, ' ');
}

function evidenceValue(key: string, value: unknown): string {
  if (value === null) return 'Not reported';
  if ((key === 'from_level' || key === 'to_level') && typeof value === 'number') return `H${value}`;
  if (typeof value === 'object') {
    const text = JSON.stringify(value);
    return text.length > MAX_EVIDENCE_TEXT ? `${text.slice(0, MAX_EVIDENCE_TEXT)}… (shortened)` : text;
  }
  return String(value);
}

function evidenceEntries(evidence: unknown): [string, unknown][] {
  return typeof evidence === 'object' && evidence !== null && !Array.isArray(evidence) ? Object.entries(evidence) : [];
}

/** Link rules list the pages that contain the link (site-rules/links.ts: the target's source pages). */
const LINK_RULES = new Set([
  'links.internal.broken', 'links.internal.redirects_to_broken', 'links.internal.redirected', 'links.internal.to_unavailable_page',
  'indexability.blocked_by_robots_but_linked',
]);
export const affectedPagesTitle = (ruleId: string, count: number) =>
  `${LINK_RULES.has(ruleId) ? 'Pages linking to it' : 'Affected pages'} (${count})`;

/** The pages a site-wide finding lists, one bounded page at a time. */
export function AffectedPages({ projectId, runId, findingId, total, pageHref }: {
  projectId: string; runId: string; findingId: string; total: number; pageHref: (pageId: string) => string;
}) {
  const pages = useCursorPages(`${runId}:${findingId}`);
  const result = useFindingPages(projectId, runId, findingId, pages.cursor);
  if (result.isPending) return <InlineLoading label="Loading affected pages" />;
  if (result.isError || !result.data) return <InlineError message={errorMessage(result.error, 'Could not load the affected pages.')} onRetry={() => void result.refetch()} />;
  const data = result.data;
  return (
    <div className="space-y-2">
      <ul className="divide-y divide-[var(--border)] rounded-[8px] border border-[var(--border)]" aria-label="Pages of this finding">
        {data.items.map((page) => (
          <li key={page.id}>
            <Link to={pageHref(page.id)} className="block px-3 py-2 font-mono text-[12px] text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]">
              <span className="break-all">{page.url}</span>
            </Link>
          </li>
        ))}
      </ul>
      <Pager label="Affected pages" pageNumber={pages.pageNumber} pageSize={25} total={total} hasMore={data.hasMore} snapshot={data.snapshot}
        onPrevious={pages.previous} onNext={() => data.nextCursor && pages.next(data.nextCursor)} />
    </div>
  );
}

/** The evidence, explanation and recommendation for one finding. Exported for tests. */
export function FindingInspection({ finding, pageHref, affected }: { finding: AuditFindingDetail; pageHref: string | null; affected?: ReactNode }) {
  const entries = evidenceEntries(finding.evidence);
  const why = whyItMatters(finding.rule_id);
  return (
    <>
      <DetailSection title="Where">
        <dl>
          <DetailRow label={finding.page ? 'Affected page' : 'Scope'}>
            {finding.page ? <PageUrl url={finding.page.url} /> : `Site-wide: ${finding.affected_pages} ${finding.affected_pages === 1 ? 'page' : 'pages'}`}
          </DetailRow>
          <DetailRow label="Rule">
            <span className="font-mono text-[12px]">{finding.rule_id}</span> · version {finding.rule_version}
            {ruleName(finding.rule_id) && <span className="text-[var(--text-secondary)]"> · {ruleName(finding.rule_id)}</span>}
          </DetailRow>
          <DetailRow label="About">{ATTRIBUTION_LABELS[finding.attribution]}</DetailRow>
          <DetailRow label="Evidence level">
            <span className="font-medium">{LEVELS[finding.evidence_level].label}</span>
            <span className="block text-[12px] text-[var(--text-secondary)]">{LEVELS[finding.evidence_level].meaning}</span>
          </DetailRow>
          <DetailRow label="Detected">{formatDateTime(finding.detected_at)}</DetailRow>
        </dl>
        {pageHref && <Link to={pageHref} className="text-[12px] text-[var(--accent)] hover:underline">Inspect this page</Link>}
      </DetailSection>

      <DetailSection title="Observed">
        <p className="text-[13px] text-[var(--text-primary)]">{finding.description}</p>
        {entries.length > 0 ? (
          <dl className="rounded-[8px] border border-[var(--border)] px-3 py-1">
            {entries.map(([key, value]) => (
              <DetailRow key={key} label={evidenceLabel(key)}><span className="break-words">{evidenceValue(key, value)}</span></DetailRow>
            ))}
          </dl>
        ) : (
          <p className="text-[12px] text-[var(--text-secondary)]">This check records no additional observed values.</p>
        )}
        <p className="text-[11px] text-[var(--text-secondary)]">In URLs, every query value, fragments and token-like path segments are shown as ***.</p>
      </DetailSection>

      {affected && <DetailSection title={affectedPagesTitle(finding.rule_id, finding.affected_pages)}>{affected}</DetailSection>}

      {why && (
        <DetailSection title="Why it matters">
          <p className="text-[13px] text-[var(--text-secondary)]">{why}</p>
        </DetailSection>
      )}

      <DetailSection title="Recommended action">
        <p className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-[13px] text-[var(--text-primary)]">
          {finding.recommendation}
        </p>
        <p className="text-[11px] text-[var(--text-secondary)]">From the deterministic rule. Not AI-generated.</p>
      </DetailSection>
    </>
  );
}

type Props = { projectId: string; runId: string; findingId: string; pageHref: (pageId: string) => string; onClose: () => void };

export function FindingDetail({ projectId, runId, findingId, pageHref, onClose }: Props) {
  const result = useFinding(projectId, runId, findingId);
  const finding = result.data ?? null;
  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent aria-describedby={undefined}>
        <SheetHeader>
          <SheetTitle>{finding ? finding.title : result.isPending ? 'Finding' : 'Finding not found'}</SheetTitle>
          {finding && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px]">
              <SeverityPill severity={finding.severity} />
              <EvidenceLevelBadge level={finding.evidence_level} describe={false} />
              <span className="text-[var(--text-secondary)]">{CATEGORY_LABELS[finding.category]}</span>
            </div>
          )}
        </SheetHeader>
        <SheetBody className="space-y-6">
          {result.isPending ? <InlineLoading label="Loading finding" />
            : result.isError ? <InlineError message={errorMessage(result.error, 'Could not load the finding.')} onRetry={() => void result.refetch()} />
            : finding ? (
              <FindingInspection finding={finding} pageHref={finding.page ? pageHref(finding.page.id) : null}
                affected={finding.affected_pages > 0
                  ? <AffectedPages projectId={projectId} runId={runId} findingId={finding.id} total={finding.affected_pages} pageHref={pageHref} />
                  : undefined} />
            )
            : <p className="text-[13px] text-[var(--text-secondary)]">This finding is not part of the analysis being viewed.</p>}
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}
