import type { EvidenceLevel } from '@/src/lib/api/auditSchemas';
import { EVIDENCE_LABELS } from '../evidenceLevels';

/**
 * How strongly a finding is supported (derived on the server), as text with its meaning as a tooltip. Screen readers also
 * hear the meaning, except inside a link (describe=false), where it would make the link name long.
 */
export function EvidenceLevelBadge({ level, describe = true }: { level: EvidenceLevel; describe?: boolean }) {
  const { label, meaning } = EVIDENCE_LABELS[level];
  return (
    <span title={meaning} className="inline-flex shrink-0 items-center rounded-[4px] bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
      {label}{describe && <span className="sr-only">: {meaning}</span>}
    </span>
  );
}
