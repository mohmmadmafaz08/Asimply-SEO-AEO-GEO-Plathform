import type { EvidenceLevel } from '@/src/lib/api/auditSchemas';

/**
 * Evidence levels are derived on the server (audit_internal.rule_levels, the finding's attribution and the observations
 * recorded in its evidence), so lists, filters and counts agree across the whole result set. The client only labels
 * them. Order: strongest support first, then limitations and rules without a level.
 */
export const EVIDENCE_LEVELS: readonly EvidenceLevel[] = ['confirmed', 'observed', 'advisory', 'limitation', 'unrated'];

export const EVIDENCE_LABELS: Record<EvidenceLevel, { label: string; meaning: string }> = {
  confirmed: { label: 'Confirmed', meaning: 'Seen on two checks at least 30 seconds apart.' },
  observed: { label: 'Observed', meaning: 'Read from what the page or site returned during this analysis (one observation).' },
  advisory: { label: 'Advisory', meaning: 'Based on a guideline threshold or an estimated similarity. Check before acting.' },
  limitation: { label: 'Analysis limitation', meaning: 'Something this analysis could not assess. It is not necessarily a problem with the website.' },
  unrated: { label: 'Not rated', meaning: 'This check has no evidence level yet.' },
};
