import type { EvidenceLevel } from '@/src/lib/api/auditSchemas';
import { EVIDENCE_LABELS } from '../evidenceLevels';

/**
 * How strongly a finding is supported (derived on the server), as plain text with its meaning as a tooltip. Screen readers also
 * hear the meaning, except inside a link (describe=false), where it would make the link name long.
 */
export function EvidenceLevelBadge({ level, describe = true }: { level: EvidenceLevel; describe?: boolean }) {
  const { label, meaning } = EVIDENCE_LABELS[level];
  return (
    <span title={meaning} className="shrink-0 whitespace-nowrap text-xs text-muted">
      {label}{describe && <span className="sr-only">: {meaning}</span>}
    </span>
  );
}
