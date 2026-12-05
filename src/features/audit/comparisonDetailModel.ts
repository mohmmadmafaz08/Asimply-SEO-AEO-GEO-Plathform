import type { ComparisonClass } from '@/src/lib/api/auditComparisonApi';
import type { ComparisonItem } from '@/src/lib/api/auditLinkSchemas';
import { basisText, reasonText } from './comparisonModel';

/**
 * Wording of the comparison detail panel (M4.8d). The explanation of an item is always the server's own code (basis
 * or reason) in words; a code without wording is shown as recorded. Nothing here infers a cause the server did not
 * return.
 */

/** What the panel calls the class-establishing evidence. */
export const EXPLANATION_TITLE: Record<ComparisonClass, string> = {
  new: 'Why it is new',
  not_comparable_new: 'Why the baseline cannot be compared',
  persistent: 'Why it is persistent',
  rule_changed: 'Why the results are not directly comparable',
  resolved: 'Evidence of resolution',
  superseded: 'Why it is superseded, not resolved',
  not_reassessed: 'What is missing to reassess it',
};

/** A deterministic next step per class (no promise of an outcome). */
export const NEXT_ACTION: Record<ComparisonClass, string> = {
  new: 'Review the current finding and follow its recommended action.',
  not_comparable_new: 'Review the current finding. Whether it already existed at the baseline cannot be established from the stored analyses.',
  persistent: 'The issue is still detected: follow the recommended action of the current finding.',
  rule_changed: 'Review the current finding as reported by the current rule version; do not compare it with the earlier result.',
  resolved: 'No action is needed for this finding in the current analysis. A later analysis will show whether it stays resolved.',
  superseded: 'Investigate the current failure of this page; the earlier finding was replaced by it, not resolved.',
  not_reassessed: 'Run an analysis that fetches this page again and collects the evidence named above to learn whether the issue remains.',
};

/**
 * The server's reason for the class, in words (an unknown code reads "Recorded reason: <code>"). Persistent and
 * rule-changed items carry no code: their explanation is the class definition itself (the same fingerprint in both
 * runs) and the rule versions.
 */
export function explain(item: ComparisonItem): string[] {
  const code = item.basis ?? item.reason;
  const described = code ? (item.basis ? basisText(code) : reasonText(code)) : null;
  const lines: string[] = [];
  if (item.class === 'persistent') {
    lines.push('The same finding (same rule, page and subject) was stored by both analyses, with the same rule version.');
    if (item.base_attribution && item.attribution && item.base_attribution !== item.attribution) {
      lines.push('Its attribution changed between the analyses (for example from the website to the rendering service).');
    }
  }
  if (item.class === 'rule_changed') {
    lines.push(`The same finding was stored by both analyses, but by rule version ${item.base_rule_version ?? 'unknown'} in the baseline and `
      + `version ${item.rule_version ?? 'unknown'} in the current analysis. A rule change can alter what is detected, so the two results are not directly comparable.`);
  }
  if (described) lines.push(described.text);
  else if (item.class !== 'persistent' && item.class !== 'rule_changed') lines.push('The server returned no reason for this classification.');
  return lines;
}
