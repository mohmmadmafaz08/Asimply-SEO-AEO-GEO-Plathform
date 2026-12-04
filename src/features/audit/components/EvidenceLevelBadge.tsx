import { EVIDENCE_LABELS, type FindingEvidence } from '../evidenceLevels';

/** How strongly a finding is supported, as text (with its meaning as a tooltip and for screen readers). */
export function EvidenceLevelBadge({ level }: { level: FindingEvidence }) {
  if (level === null) return null;
  const { label, meaning } = EVIDENCE_LABELS[level];
  return (
    <span title={meaning} className="inline-flex shrink-0 items-center rounded-[4px] bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
      {label}<span className="sr-only">: {meaning}</span>
    </span>
  );
}
