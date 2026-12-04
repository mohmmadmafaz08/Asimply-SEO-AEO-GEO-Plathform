import type { AuditOverview } from '@/src/lib/api/auditSchemas';
import { groupOutcomeCounts, type LinkOutcomeGroup } from './linkOutcomes';

/** One stage of the internal link-check pipeline. value null: not recorded for this run (never shown as 0). */
export type LinkStage = { key: string; label: string; value: number | null; note: string; group?: LinkOutcomeGroup };

/**
 * The stages a planned internal link target passes, from exact server counts only:
 * eligible (stored at aggregation) ⊇ planned (one check row each) ⊇ requested (at least one request attempt).
 * Every planned target ends in exactly one outcome group; "not checked" is the same set as the Links filter of that name.
 * Discovered links before deduplication and eligibility are not stored, so they are not counted here.
 */
export function linkStages(overview: AuditOverview): LinkStage[] {
  const targets = overview.link_targets;
  const eligible = overview.summary?.link_targets_eligible ?? null;
  const groups = groupOutcomeCounts(targets.by_outcome);
  const requested = targets.requested ?? null;
  return [
    { key: 'eligible', label: 'Eligible targets', value: eligible,
      note: 'Distinct internal addresses linked from fetched pages, other than pages the crawl analysed itself.' },
    { key: 'not_planned', label: 'Eligible but not planned', value: eligible === null ? null : Math.max(eligible - targets.total, 0),
      note: 'Beyond the run\'s link-check limit (targets are planned most-linked first).' },
    { key: 'planned', label: 'Planned for checking', value: targets.total, note: 'Each planned target appears in the Links list.' },
    { key: 'requested', label: 'Requested', value: requested,
      note: 'At least one request was attempted. Includes targets refused at a later redirect hop.' },
    { key: 'not_requested', label: 'Planned but not requested', value: requested === null ? null : targets.total - requested,
      note: 'Refused before the first request (robots.txt, scope, check limit) or not reached.' },
    { key: 'broken', label: 'Confirmed broken', value: groups.confirmed_broken, group: 'confirmed_broken',
      note: 'Two 404 or 410 answers at least 30 seconds apart.' },
    { key: 'not_checked', label: 'Not checked', value: groups.not_checked, group: 'not_checked',
      note: 'Out of scope, check limit reached, not requested or unfinished: no conclusion about the target.' },
  ];
}
