import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle } from '@/src/components/ui/sheet';
import type { ComparisonItem } from '@/src/lib/api/auditLinkSchemas';
import { CATEGORY_LABELS, runReference } from '../model';
import { CLASS_COPY, sideState } from '../comparisonModel';
import { EXPLANATION_TITLE, explain, NEXT_ACTION } from '../comparisonDetailModel';
import { errorMessage } from '../useAudit';
import { useComparisonItem } from '../useComparisonItem';
import { ClassLabel } from './ComparisonSummary';
import { CurrentFailure, FindingSide, PageObservation } from './ComparisonSides';
import { DetailRow, DetailSection, SeverityPill } from './primitives';
import { InlineError, InlineLoading } from './states';

type Pair = { projectId: string; baseId: string; currentId: string };

const version = (value: number | null) => (value === null ? 'Not stored' : `Version ${value}`);

/** Baseline → current in one place: what each analysis stored, rule versions, and the class with its meaning. */
function Direction({ item, baseId, currentId }: { item: ComparisonItem; baseId: string; currentId: string }) {
  return (
    <DetailSection title="Baseline → current">
      <dl className="rounded-[8px] border border-[var(--border)] px-3 py-1">
        <DetailRow label={`Baseline ${runReference(baseId)}`}>
          {sideState(item.class, 'base', Boolean(item.base_finding_id))}
          {item.base_finding_id && <span className="text-[var(--text-secondary)]"> · rule {version(item.base_rule_version).toLowerCase()}</span>}
        </DetailRow>
        <DetailRow label={`Current ${runReference(currentId)}`}>
          {sideState(item.class, 'current', Boolean(item.finding_id))}
          {item.finding_id && <span className="text-[var(--text-secondary)]"> · rule {version(item.rule_version).toLowerCase()}</span>}
        </DetailRow>
        <DetailRow label="Classification"><ClassLabel cls={item.class} /><span className="block text-[12px] text-[var(--text-secondary)]">{CLASS_COPY[item.class].summary}</span></DetailRow>
      </dl>
    </DetailSection>
  );
}

/** The other run's observation of the page, for a finding stored by one run only. */
function OtherRunPage({ item, projectId, baseId, currentId }: Pair & { item: ComparisonItem }) {
  if (item.base_finding_id && item.finding_id) return null;
  const inCurrent = Boolean(item.base_finding_id);
  const role = inCurrent ? 'current' : 'baseline';
  if (!item.other_page_id) {
    return item.scope === 'page' && item.other_page_id === null
      ? <p className="text-[13px] text-[var(--text-secondary)]">The {role} analysis stored no page with this address.</p>
      : null;
  }
  const title = item.class === 'resolved' || item.class === 'superseded'
    ? 'Current observation of the page' : `What the ${role} analysis recorded for this page`;
  return (
    <>
      <PageObservation projectId={projectId} runId={inCurrent ? currentId : baseId} role={role} pageId={item.other_page_id} title={title} />
      {item.class === 'superseded' && <CurrentFailure projectId={projectId} runId={currentId} pageId={item.other_page_id} />}
    </>
  );
}

/** The panel's content for one compared item (exported for tests and the layout harness). */
export function ComparisonInspection({ item, projectId, baseId, currentId }: Pair & { item: ComparisonItem }) {
  return (
    <>
      <Direction item={item} baseId={baseId} currentId={currentId} />
      <DetailSection title={EXPLANATION_TITLE[item.class]}>
        {explain(item).map((line) => <p key={line} className="text-[13px] text-[var(--text-primary)]">{line}</p>)}
        <OtherRunPage item={item} projectId={projectId} baseId={baseId} currentId={currentId} />
      </DetailSection>
      <DetailSection title="Recommended next step">
        <p className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-[13px] text-[var(--text-primary)]">{NEXT_ACTION[item.class]}</p>
      </DetailSection>
      {item.base_finding_id && (
        <FindingSide projectId={projectId} runId={baseId} role="baseline" findingId={item.base_finding_id}
          title={item.class === 'superseded' ? 'Previous failure (baseline)' : 'Baseline finding'} />
      )}
      {item.finding_id && <FindingSide projectId={projectId} runId={currentId} role="current" findingId={item.finding_id} title="Current finding" />}
    </>
  );
}

type Props = Pair & { fingerprint: string; onClose: () => void };

/** Why one compared finding got its class, with both runs' evidence. Opened from the explorer (?item=<fingerprint>). */
export function ComparisonDetail({ projectId, baseId, currentId, fingerprint, onClose }: Props) {
  const result = useComparisonItem(projectId, baseId, currentId, fingerprint);
  const item = result.item;
  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent aria-describedby={undefined} className="sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>{item ? item.title : result.isPending ? 'Compared finding' : 'Compared finding not found'}</SheetTitle>
          {item && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px]">
              <ClassLabel cls={item.class} />
              <SeverityPill severity={item.severity} />
              <span className="text-[var(--text-secondary)]">{CATEGORY_LABELS[item.category]}</span>
            </div>
          )}
        </SheetHeader>
        <SheetBody className="space-y-6">
          {result.isPending ? <InlineLoading label="Loading the compared finding" />
            : result.isError ? <InlineError message={errorMessage(result.error, 'Could not load this compared finding.')} onRetry={() => void result.refetch()} />
            : item ? <ComparisonInspection item={item} projectId={projectId} baseId={baseId} currentId={currentId} />
            : <p className="text-[13px] text-[var(--text-secondary)]">This finding is not part of the comparison of these two analyses.</p>}
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}
