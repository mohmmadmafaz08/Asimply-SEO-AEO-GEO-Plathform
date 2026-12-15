// Deterministic recovery recommendations (pure), built only from the assessment and its investigation.
// Groups: immediate investigation, short-term improvements, ongoing monitoring. Each item has a stable key (the team's
// decisions are stored against it), the problem, evidence, action, a priority with its rationale, effort, dependencies,
// how to verify the action was done, and limitations. No item promises rankings, traffic or a recovery date, and none
// changes the website: executable items become Action Plan tasks that still need approval (M6).
import { findingsOnDecliningPages, type ImpactEvidence, lostClicks, type MarkedContributor } from './evidence.ts';
import type { Outcome } from './assess.ts';
import type { InvestigationItem } from './investigate.ts';
import type { UpdateRef } from './windows.ts';

export type Group = 'immediate' | 'short_term' | 'monitoring';
export type RecoveryItem = {
  key: string; group: Group; title: string; problem: string; page: string | null; page_key: string | null; query: string | null;
  evidence: string[]; action: string; priority: 'high' | 'medium' | 'low'; priority_rationale: string; effort: 'low' | 'medium' | 'high';
  dependencies: string[]; verification: string; limitations: string; action_types: ('set_seo_title' | 'set_meta_description')[];
};

type Input = { update: UpdateRef; outcome: Outcome | 'pending'; evidence: ImpactEvidence; pages: MarkedContributor[];
  investigation: InvestigationItem[]; availableFrom: string | null; docsUrl: string | null };

const short = (key: string | null) => (key ?? '').slice(0, 16);
const has = (items: InvestigationItem[], key: string) => items.some((item) => item.key === key);
const METADATA_RULE = /^metadata\.(title|description)\./;

function immediate(input: Input): RecoveryItem[] {
  const items: RecoveryItem[] = [];
  const inspection = input.investigation.find((item) => item.key === 'inspection-problems');
  for (const page of inspection?.pages ?? []) {
    items.push({ key: `index:${short(page.page_key)}`, group: 'immediate', title: `Check why Google does not index ${page.page ?? 'this page'} as expected`,
      problem: 'URL Inspection reports this page, which lost clicks, as not indexed or indexed under another address.', page: page.page, page_key: page.page_key,
      query: null, evidence: ['inspection-problems'], action: 'Open URL Inspection in Search Console, read the coverage state, fix the cause (noindex, robots.txt, redirect, canonical) and request indexing.',
      priority: 'high', priority_rationale: 'A page that is not indexed cannot receive search clicks, so this is checked before content work.',
      effort: 'low', dependencies: [], verification: 'Run URL Inspection again from the Pages view and confirm the page is indexed with the expected canonical.',
      limitations: 'The stored inspection may predate the rollout.', action_types: [] });
  }
  for (const finding of findingsOnDecliningPages(input.evidence, input.pages).slice(0, 5)) {
    const executable = METADATA_RULE.test(finding.rule_id ?? '') && finding.page_key;
    // Keyed by fingerprint: the same problem keeps its decision and task after the next audit.
    items.push({ key: `finding:${finding.fingerprint.slice(0, 32)}`, group: 'immediate', title: `Fix: ${finding.title ?? 'audit finding'}`,
      problem: `A new ${finding.severity ?? ''} audit finding on ${finding.page ?? 'a page'} that lost clicks.`.replace('  ', ' '),
      page: finding.page, page_key: finding.page_key, query: null, evidence: ['audit-findings-declining'],
      action: executable ? 'Write a better text for this field, review it, and apply it through the approval flow.' : 'Fix the problem described in the audit finding.',
      priority: finding.severity === 'critical' || finding.severity === 'high' ? 'high' : 'medium',
      priority_rationale: 'New since the audit before the rollout and on a page whose clicks fell materially.', effort: 'low', dependencies: [],
      verification: 'Re-run the Website Audit and confirm the finding is gone.', limitations: 'The finding may be unrelated to the click change.',
      action_types: executable ? [/title/.test(finding.rule_id ?? '') ? 'set_seo_title' : 'set_meta_description'] : [] });
  }
  for (const change of input.evidence.website_changes.slice(0, 3)) {
    items.push({ key: `change:${change.task_id}`, group: 'immediate', title: `Review the change "${change.title ?? 'website change'}"`,
      problem: `Asimply ${change.event === 'rolled_back' ? 'rolled back' : 'applied'} this change on ${change.at?.slice(0, 10)}, within the compared period.`,
      page: change.page, page_key: change.page_key, query: null, evidence: ['changes-applied'],
      action: 'Compare the page before and after the change and the page\'s clicks in the Pages view; keep or revert the change deliberately.',
      priority: 'medium', priority_rationale: 'A change near the rollout is a lead worth ruling in or out early.', effort: 'low', dependencies: [],
      verification: 'Record the decision in the task notes.', limitations: 'Timing alone does not show an effect.', action_types: [] });
  }
  if (input.outcome === 'decline' || input.outcome === 'mixed') {
    items.push({ key: 'manual-actions', group: 'immediate', title: 'Check Manual actions and Security issues in Search Console',
      problem: 'Asimply cannot see manual actions or security issues.', page: null, page_key: null, query: null, evidence: ['not-measured'],
      action: 'Open Search Console, Security & Manual Actions, and confirm both reports are empty.', priority: 'medium',
      priority_rationale: 'Quick to rule out, and not visible in the data Asimply has.', effort: 'low', dependencies: [],
      verification: 'Both reports show no issues.', limitations: 'This is a check, not an indication that an action exists.', action_types: [] });
  }
  return items;
}

function shortTerm(input: Input): RecoveryItem[] {
  const items: RecoveryItem[] = [];
  const guidance = input.docsUrl ? ` Google's guidance for this update: ${input.docsUrl}` : '';
  for (const page of lostClicks(input.pages).slice(0, 5)) {
    const impressionsKept = (page.previous.impressions ?? 0) > 0
      && Math.abs(((page.current.impressions ?? 0) - (page.previous.impressions ?? 0)) / (page.previous.impressions ?? 1)) < 0.25;
    const ctr = impressionsKept && page.page_key;
    items.push({ key: `${ctr ? 'ctr' : 'page'}:${short(page.page_key ?? page.key)}`, group: 'short_term',
      title: ctr ? `Improve how ${page.label} appears in results` : `Review ${page.label} against the queries it lost`,
      problem: `Clicks fell from ${page.previous.clicks ?? 0} to ${page.current.clicks ?? 0}${ctr ? `, while impressions changed by less than 25% (${page.previous.impressions ?? 0} to ${page.current.impressions ?? 0})` : ''} (post-update window against the baseline).`,
      page: page.label, page_key: page.page_key, query: null, evidence: ['page-decline'],
      action: (ctr ? 'Rewrite the SEO title and meta description so they describe the page accurately for its main queries, then apply them through the approval flow.'
        : 'Compare the page with the queries that lost clicks (query view) and improve how completely and clearly it answers them.') + guidance,
      priority: 'high', priority_rationale: 'One of the pages with the largest material click loss.', effort: ctr ? 'low' : 'medium',
      dependencies: input.investigation.some((item) => item.key === 'inspection-problems' && item.pages?.some((p) => p.page_key === page.page_key))
        ? [`index:${short(page.page_key)}`] : [],
      verification: ctr ? 'After applying, Asimply re-reads the live page to confirm the new text. Compare the page\'s CTR in a later assessment.'
        : 'Record what changed on the page; compare its clicks in a later assessment over equal windows.',
      limitations: 'Changes are not guaranteed to restore clicks; Google re-evaluates pages on its own schedule.',
      action_types: ctr ? ['set_seo_title', 'set_meta_description'] : [] });
  }
  for (const row of input.evidence.landing_changes.slice(0, 3)) {
    items.push({ key: `landing:${short(row.key)}`, group: 'short_term', title: `Decide which page should answer "${row.query}"`,
      problem: `Google showed ${row.after.page ?? 'another page'} instead of ${row.before.page ?? 'the earlier page'} most often after the update.`,
      page: row.before.page, page_key: row.before.page_key, query: row.query, evidence: ['landing-changes'],
      action: 'Choose the page that should answer this query; make it the clearest match and link to it from the other page.',
      priority: 'medium', priority_rationale: 'Competing pages of the same site can split clicks.', effort: 'medium', dependencies: [],
      verification: 'In a later assessment, check which page receives the query\'s clicks.', limitations: 'Based on the page with the most clicks in each window.',
      action_types: [] });
  }
  return items;
}

function monitoring(input: Input): RecoveryItem[] {
  if (input.outcome === 'pending') {
    return [{ key: 'wait-for-data', group: 'monitoring', title: 'Wait for complete data before acting on this update',
      problem: 'The update is still rolling out or too recent to compare equal windows.', page: null, page_key: null, query: null, evidence: [],
      action: `Keep Search Console synchronized; Asimply assesses the update automatically${input.availableFrom ? ` once data through ${input.availableFrom} is final` : ' after Google marks it complete'}.`,
      priority: 'low', priority_rationale: 'Acting on incomplete data risks reacting to normal fluctuation.', effort: 'low', dependencies: [],
      verification: 'The assessment shows a final or early result.', limitations: 'The preliminary comparison is not a classification.', action_types: [] }];
  }
  const items: RecoveryItem[] = [{ key: 'reassess', group: 'monitoring', title: 'Compare again after the next weeks of data',
    problem: 'One assessment is a single comparison of two windows.', page: null, page_key: null, query: null, evidence: [],
    action: 'Keep Search Console synchronized; the progress comparison updates after each synchronization.', priority: 'low',
    priority_rationale: 'Shows whether the change persists, without reacting to single days.', effort: 'low', dependencies: [],
    verification: 'The progress section compares the latest weeks with the baseline over equal windows.',
    limitations: 'A later improvement does not show which action, if any, caused it.', action_types: [] }];
  const declining = lostClicks(input.pages).filter((row) => row.page_key);
  if (declining.length > 0) {
    items.push({ key: 'monitor-pages', group: 'monitoring', title: 'Monitor the pages that lost clicks',
      problem: `${declining.length} page${declining.length === 1 ? '' : 's'} lost clicks materially.`, page: null, page_key: null, query: null,
      evidence: ['page-decline'], action: 'Add these pages to Monitored pages in the Monitoring tab so alerts cover them.', priority: 'low',
      priority_rationale: 'Alerts show further changes on these pages within a week.', effort: 'low', dependencies: [],
      verification: 'The pages appear under Monitored pages.', limitations: 'Monitoring detects changes; it does not explain them.', action_types: [] });
  }
  return items;
}

export function recoveryPlan(input: Input): RecoveryItem[] {
  if (input.outcome === 'pending') return monitoring(input);
  if (input.outcome === 'decline' || input.outcome === 'mixed') return [...immediate(input), ...shortTerm(input), ...monitoring(input)];
  return has(input.investigation, 'inspection-problems') ? [...immediate(input), ...monitoring(input)] : monitoring(input);
}
