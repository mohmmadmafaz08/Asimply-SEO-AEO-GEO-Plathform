import { Link } from 'react-router-dom';
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/src/components/ui/sheet';
import type { AuditFinding } from '@/src/lib/api/auditApi';
import { formatDateTime } from '@/src/lib/utils';
import { CATEGORY_LABELS, runReference } from '../model';
import { ruleName, whyItMatters } from '../ruleCatalog';
import { DetailRow, DetailSection, PageUrl, SeverityPill } from './primitives';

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

function evidenceLabel(key: string): string {
  return EVIDENCE_LABELS[key] ?? key.replace(/_/g, ' ');
}

function evidenceValue(key: string, value: string | number | boolean | null): string {
  if (value === null) return 'Not reported';
  if ((key === 'from_level' || key === 'to_level') && typeof value === 'number') return `H${value}`;
  return String(value);
}

type Props = {
  finding: AuditFinding | null;
  pageHref: string | null;
  onClose: () => void;
};

/** The evidence, explanation and recommendation for one finding. Exported for tests. */
export function FindingInspection({ finding, pageHref }: { finding: AuditFinding; pageHref: string | null }) {
  const entries = Object.entries(finding.evidence);
  const why = whyItMatters(finding.ruleId);
  return (
    <>
      <DetailSection title="Where">
        <dl>
          <DetailRow label="Affected page"><PageUrl url={finding.pageUrl} /></DetailRow>
          <DetailRow label="Rule">
            <span className="font-mono text-[12px]">{finding.ruleId}</span> · version {finding.ruleVersion}
            {ruleName(finding.ruleId) && <span className="text-[var(--text-secondary)]"> · {ruleName(finding.ruleId)}</span>}
          </DetailRow>
          <DetailRow label="Detected">{formatDateTime(finding.detectedAt)} · run {runReference(finding.runId)}</DetailRow>
        </dl>
        {pageHref && (
          <Link to={pageHref} className="text-[12px] text-[var(--accent)] hover:underline">Inspect this page</Link>
        )}
      </DetailSection>

      <DetailSection title="Observed">
        <p className="text-[13px] text-[var(--text-primary)]">{finding.description}</p>
        {entries.length > 0 ? (
          <dl className="rounded-[8px] border border-[var(--border)] px-3 py-1">
            {entries.map(([key, value]) => (
              <DetailRow key={key} label={evidenceLabel(key)}>
                <span className="break-words">{evidenceValue(key, value)}</span>
              </DetailRow>
            ))}
          </dl>
        ) : (
          <p className="text-[12px] text-[var(--text-muted)]">This check records no additional observed values.</p>
        )}
      </DetailSection>

      {why && (
        <DetailSection title="Why it matters">
          <p className="text-[13px] text-[var(--text-secondary)]">{why}</p>
        </DetailSection>
      )}

      <DetailSection title="Recommended action">
        <p className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-[13px] text-[var(--text-primary)]">
          {finding.recommendation}
        </p>
        <p className="text-[11px] text-[var(--text-muted)]">From the deterministic rule. Not AI-generated.</p>
      </DetailSection>
    </>
  );
}

export function FindingDetail({ finding, pageHref, onClose }: Props) {
  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent aria-describedby={undefined}>
        <SheetHeader>
          <SheetTitle>{finding ? finding.title : 'Finding not found'}</SheetTitle>
          {finding && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px]">
              <SeverityPill severity={finding.severity} />
              <span className="text-[var(--text-secondary)]">{CATEGORY_LABELS[finding.category]}</span>
            </div>
          )}
        </SheetHeader>
        <SheetBody className="space-y-6">
          {finding
            ? <FindingInspection finding={finding} pageHref={pageHref} />
            : <p className="text-[13px] text-[var(--text-secondary)]">This finding is not part of the analysis being viewed.</p>}
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}
