import type { FindingAttribution } from '@/src/lib/api/auditSchemas';
import type { EvidenceLevel } from './catalog/types';
import { ruleEntry } from './ruleCatalog';

/**
 * The evidence level shown for one finding: the rule's level from the catalog, combined with the
 * finding's attribution and its stored evidence. A finding not attributed to the website is an
 * analysis limitation (what we could not assess), never a website issue of any level. A rule that is
 * confirmed only by repeated observations stays "observed" when the evidence does not record them.
 * A rule missing from the catalog gets no level rather than a guessed one.
 */
export type FindingEvidence = EvidenceLevel | 'limitation' | null;

export function findingEvidenceLevel(finding: { rule_id: string; attribution: FindingAttribution; evidence?: unknown }): FindingEvidence {
  if (finding.attribution !== 'website') return 'limitation';
  const entry = ruleEntry(finding.rule_id);
  if (!entry) return null;
  if (entry.level === 'confirmed' && entry.needsObservations !== undefined && finding.evidence !== undefined
    && observations(finding.evidence) < entry.needsObservations) return 'observed';
  return entry.level;
}

function observations(evidence: unknown): number {
  if (typeof evidence !== 'object' || evidence === null || Array.isArray(evidence)) return 0;
  const value = (evidence as Record<string, unknown>).observations;
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;
}

export const EVIDENCE_LABELS: Record<Exclude<FindingEvidence, null>, { label: string; meaning: string }> = {
  confirmed: { label: 'Confirmed', meaning: 'Verified by repeated checks or by our own request to the website.' },
  observed: { label: 'Observed', meaning: 'Read directly from what the page or site returned during this analysis.' },
  advisory: { label: 'Advisory', meaning: 'Based on a guideline threshold or an estimated similarity. Check before acting.' },
  limitation: { label: 'Analysis limitation', meaning: 'Something this analysis could not assess. It is not necessarily a problem with the website.' },
};

/** Rule ids of one level, for filtering the issue list by level through the existing rule filter. */
export function rulesWithLevel(catalog: Record<string, { level: EvidenceLevel }>, level: EvidenceLevel): string[] {
  return Object.entries(catalog).filter(([, entry]) => entry.level === level).map(([id]) => id).sort();
}
