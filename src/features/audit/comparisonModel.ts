import type { ComparisonClass } from '@/src/lib/api/auditComparisonApi';

/**
 * Wording for the historical comparison (M4.8). Every explanation maps a code the server returned; a code without
 * wording here is shown as recorded (describeCode), never replaced by a generated explanation. "Fixed" is never used:
 * resolved means the current analysis affirmatively observed the subject without the problem; superseded and not
 * reassessed are not resolutions.
 */
export const COMPARISON_CLASSES = [
  'new', 'not_comparable_new', 'persistent', 'rule_changed', 'resolved', 'superseded', 'not_reassessed',
] as const satisfies readonly ComparisonClass[];

export type ClassTone = 'negative' | 'neutral' | 'positive' | 'caution';
type ClassCopy = { label: string; summary: string; tone: ClassTone };

export const CLASS_COPY: Record<ComparisonClass, ClassCopy> = {
  new: { label: 'New', tone: 'negative',
    summary: 'Detected in the current analysis only; the baseline examined the same subject and did not detect it.' },
  not_comparable_new: { label: 'New, not comparable', tone: 'caution',
    summary: 'Detected in the current analysis only; the baseline cannot show whether it already existed.' },
  persistent: { label: 'Persistent', tone: 'negative', summary: 'Detected in both analyses by the same rule version.' },
  rule_changed: { label: 'Rule changed', tone: 'caution',
    summary: 'Detected in both analyses, but by different rule versions, so the two results are not directly comparable.' },
  resolved: { label: 'Resolved', tone: 'positive',
    summary: 'Detected in the baseline only, and the current analysis re-examined the subject and observed it without this problem.' },
  superseded: { label: 'Superseded', tone: 'caution',
    summary: 'Detected in the baseline only; the current analysis observed a different failure of the same page. Not resolved.' },
  not_reassessed: { label: 'Not reassessed', tone: 'neutral',
    summary: 'Detected in the baseline only; the current analysis has no observation that could confirm or rule it out. Not resolved.' },
};

const BASIS: Record<string, string> = {
  availability_restored_confirmed: 'The page answered successfully to both the rendering provider and our own request.',
  availability_restored: 'The page answered successfully to the rendering provider.',
  page_fetched: 'The page was fetched successfully.',
  links_removed: 'Every page that linked to the destination was re-examined with complete links, and none links to it now.',
  group_members_reassessed: 'Every affected page was re-examined and no longer forms this group.',
  destination_available: 'The destination was confirmed available.',
  robots_allows_destination: 'robots.txt allowed the destination in the current analysis.',
  declaration_changed: 'The page no longer declares the problematic value.',
  both_pages_reassessed: 'Both affected pages were re-examined.',
  orphan_rule_evaluated: 'The page is still listed in the sitemap and the orphan rule was evaluated.',
  page_reassessed: 'The homepage was analysed again with the same rule.',
  signals_collected: 'The signals this rule needs were collected for the page.',
  listed_and_reassessed: 'The page is listed in a complete sitemap read and was re-examined.',
  different_failure: 'The page now fails differently, so this finding was replaced by another problem.',
};

const REASON: Record<string, string> = {
  rule_version_unknown: 'The analysis has no recorded rule versions, so its rules cannot be matched.',
  rule_not_executed: 'The rule did not run in that analysis.',
  rule_version_changed: 'The rule version differs between the analyses.',
  page_not_assessed: 'The homepage was not assessed in that analysis.',
  no_reassessment_rule: 'There is no defined way to re-examine this rule.',
  extractor_changed: 'The page extractor changed, and this rule depends on it.',
  page_not_crawled: 'The page was not crawled in that analysis.',
  page_failed: 'The page could not be fetched in that analysis.',
  page_not_2xx: 'The page did not answer successfully in that analysis.',
  signal_incomplete: 'The signals this rule needs were not completely collected.',
  status_still_observed: 'The same status was still observed.',
  own_status_not_checked: 'Our own request did not check the page status.',
  status_unknown: 'The page status was not recorded.',
  referring_pages_not_reassessed: 'Not every page that linked to the destination was re-examined.',
  still_linked: 'A page still links to the destination.',
  link_coverage_incomplete: 'Links were not collected for every page.',
  orphan_coverage_insufficient: 'Link coverage was not sufficient to evaluate orphan pages.',
  rule_not_evaluated: 'The site-wide rule was not fully evaluated.',
  finding_limit: 'The finding limit was reached, so absence proves nothing.',
  affected_pages_unknown: 'The affected pages of the finding are not known.',
  affected_pages_not_reassessed: 'Not every affected page was re-examined.',
  group_changed: 'The group of affected pages changed.',
  subject_unrecognized: 'The subject of the finding could not be identified.',
  robots_not_evaluated: 'robots.txt was not evaluated for the destination.',
  destination_not_reassessed: 'The destination was not re-examined.',
  declaration_unverifiable: 'The declared value could not be verified.',
  sitemap_membership_unverifiable: 'Sitemap membership could not be verified.',
};

const LIMITATION: Record<string, string> = {
  base_rule_versions_unknown: 'The baseline has no recorded rule versions: most of its findings cannot be reassessed.',
  compared_rule_versions_unknown: 'The current analysis has no recorded rule versions: its new findings cannot be compared.',
  extractor_changed: 'The page extractor changed between the analyses: extractor-dependent rules are not compared.',
  base_run_partial: 'The baseline was a partial crawl: its coverage is not equivalent to a complete crawl.',
  compared_run_partial: 'The current analysis was a partial crawl: its coverage is not equivalent to a complete crawl.',
};

const INCOMPATIBLE: Record<string, string> = {
  same_run: 'The baseline and current analysis are the same analysis.',
  run_not_succeeded: 'One of the analyses did not finish successfully.',
  scope_differs: 'The analyses have different scopes (homepage and full site).',
  base_not_older: 'The baseline must be older than the current analysis.',
  // Decided in the browser from the loaded history (comparePair), before any comparison request.
  no_older_partner: 'There is no earlier successful analysis of the same scope to use as the baseline.',
  no_newer_partner: 'There is no later successful analysis of the same scope to compare with this baseline.',
};

/** The recorded code with wording when it is known; the code itself otherwise. */
function describeCode(table: Record<string, string>, code: string): { text: string; known: boolean } {
  const text = table[code];
  return text ? { text, known: true } : { text: `Recorded reason: ${code}`, known: false };
}

export const basisText = (basis: string) => describeCode(BASIS, basis);
export const reasonText = (reason: string) => describeCode(REASON, reason);
export const limitationText = (code: string) => describeCode(LIMITATION, code);
export const incompatibleText = (reason: string) => describeCode(INCOMPATIBLE, reason);

/**
 * What one side of a compared finding shows. A finding present in that run is "Detected"; an absent one is described by
 * the class, never assumed fixed: only new (baseline) and resolved (current) mean the run looked and did not detect it.
 */
export function sideState(cls: ComparisonClass, side: 'base' | 'current', present: boolean): string {
  if (present) return 'Detected';
  if (side === 'base') return cls === 'new' ? 'Not detected' : 'No comparable observation';
  if (cls === 'resolved') return 'Not detected';
  if (cls === 'superseded') return 'Different failure';
  return 'Not reassessed';
}

/** Counts for all seven classes, 0 for a class the server returned no rows for. */
export function classCounts(counts: Record<string, number> | undefined): Record<ComparisonClass, number> {
  return Object.fromEntries(COMPARISON_CLASSES.map((cls) => [cls, counts?.[cls] ?? 0])) as Record<ComparisonClass, number>;
}
