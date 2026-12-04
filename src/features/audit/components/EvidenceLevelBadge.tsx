import type { EvidenceLevel } from '@/src/lib/api/auditSchemas';
import { EVIDENCE_LABELS } from '../evidenceLevels';

/** How strongly a finding is supported (derived on the server), as text with its meaning for tooltips and screen readers. */
export function EvidenceLevelBadge({ level }: { level: EvidenceLevel }) {
  const { label, meaning } = EVIDENCE_LABELS[level];
  return (
    <span title={meaning} className="inline-flex shrink-0 items-center rounded-[4px] bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
      {label}<span className="sr-only">: {meaning}</span>
    </span>
  );
}
