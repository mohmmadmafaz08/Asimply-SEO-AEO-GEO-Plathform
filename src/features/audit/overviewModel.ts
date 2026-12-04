import type { AuditOverview } from '@/src/lib/api/auditSchemas';
import { groupOutcomeCounts, LINK_GROUP_LABELS, LINK_OUTCOME_GROUPS } from './linkOutcomes';

// Overview figures derived only from the server's exact counts of one run (never from a partial list).
// "Not available" (the analysis did not collect it) is kept apart from a measured zero.

/** Status tones (validated: no two adjacent tones too close; every segment is also labelled with its count). */
export type Tone = 'success' | 'low' | 'medium' | 'critical' | 'muted';
export type Segment = { key: string; label: string; count: number; tone: Tone };
export type Distribution = { segments: Segment[]; total: number };

type Known = Record<string, { label: string; tone: Tone }>;

/** Known keys in a fixed order, then any key a newer server adds (labelled as is), zero counts left out. */
export function distribution(counts: Record<string, number>, known: Known): Distribution {
  const order = [...Object.keys(known), ...Object.keys(counts).filter((key) => !(key in known)).sort()];
  const segments = order.filter((key) => (counts[key] ?? 0) > 0)
    .map((key) => ({ key, label: known[key]?.label ?? key, count: counts[key], tone: known[key]?.tone ?? 'muted' }));
  return { segments, total: segments.reduce((sum, segment) => sum + segment.count, 0) };
}

export const STATUS_CLASSES: Known = {
  '2xx': { label: '2xx success', tone: 'success' },
  '3xx': { label: '3xx redirect', tone: 'low' },
  '4xx': { label: '4xx client error', tone: 'critical' },
  '5xx': { label: '5xx server error', tone: 'critical' },
  failed: { label: 'Could not be fetched', tone: 'muted' },
  unknown: { label: 'Status not reported', tone: 'muted' },
};

export const INDEXABILITY: Known = {
  indexable: { label: 'Indexable', tone: 'success' },
  non_indexable: { label: 'Not indexable', tone: 'medium' },
  unknown: { label: 'Undetermined', tone: 'muted' },
  not_collected: { label: 'Not collected', tone: 'muted' },
};

const OUTCOME_TONES: Record<(typeof LINK_OUTCOME_GROUPS)[number], Tone> = {
  confirmed_broken: 'critical', redirected: 'low', access_restricted: 'medium', rate_limited: 'medium', temporarily_unreachable: 'medium',
  robots_blocked: 'muted', not_checked: 'muted', inconclusive: 'muted', reachable: 'success',
};
const LINK_GROUPS: Known = Object.fromEntries(LINK_OUTCOME_GROUPS.map((group) => [group, { label: LINK_GROUP_LABELS[group], tone: OUTCOME_TONES[group] }]));

/** A value the analysis measured, or the reason it is not available. */
export type Measured<T> = { kind: 'measured'; value: T } | { kind: 'unavailable'; reason: string };

const HOMEPAGE_ONLY = 'Homepage analyses do not crawl other pages or verify links. Run a website analysis to collect this.';
const NO_SUMMARY = 'This analysis did not reach its final summary, so these figures were not recorded.';

export function linkDistribution(overview: AuditOverview): Measured<Distribution> {
  if (overview.run.scope === 'homepage') return { kind: 'unavailable', reason: HOMEPAGE_ONLY };
  if (!overview.summary && overview.link_targets.total === 0) return { kind: 'unavailable', reason: NO_SUMMARY };
  return { kind: 'measured', value: distribution(groupOutcomeCounts(overview.link_targets.by_outcome), LINK_GROUPS) };
}

/** Confirmed broken links: two matching 404/410 observations. Not available for homepage runs. */
export function confirmedBrokenLinks(overview: AuditOverview): Measured<number> {
  const links = linkDistribution(overview);
  if (links.kind === 'unavailable') return links;
  return { kind: 'measured', value: overview.link_targets.by_outcome.confirmed_broken ?? 0 };
}

export function skippedPages(overview: AuditOverview): Measured<number> {
  if (overview.run.scope === 'homepage') return { kind: 'unavailable', reason: HOMEPAGE_ONLY };
  return overview.summary ? { kind: 'measured', value: overview.summary.pages_skipped } : { kind: 'unavailable', reason: NO_SUMMARY };
}

export const SKIP_REASONS: Record<string, string> = {
  robots: 'Blocked by robots.txt',
  out_of_scope: 'Outside the verified website',
  depth: 'Beyond the link depth limit',
  limit: 'Page limit of the analysis reached',
  budget: 'Crawl budget reached',
  non_html: 'Not an HTML page',
  duplicate_redirect: 'Redirects to a page already crawled',
  provider_unavailable: 'Page rendering service unavailable',
  time_limit: 'Time limit of the analysis reached',
  step_limit: 'Step limit of the analysis reached',
  not_completed: 'Not completed before the analysis ended',
  lease_expired: 'Not completed before the analysis ended',
};

export const FAILURE_ATTRIBUTIONS: Record<string, string> = {
  website: 'The website did not answer our own request either',
  provider: 'Page rendering service failed',
  crawler_policy: 'Stopped by the crawler\'s safety rules',
  unknown: 'Cause could not be determined',
};

export type LimitationLine = { key: string; label: string; count: number | null };

/** What this analysis could not assess, from the stored summary. Empty when nothing was recorded. */
export function limitationLines(overview: AuditOverview): LimitationLine[] {
  const summary = overview.summary;
  const lines: LimitationLine[] = [];
  for (const [reason, count] of Object.entries(summary?.crawl_limitations.skipped_by_reason ?? {})) {
    if (count > 0) lines.push({ key: `skip:${reason}`, label: `Pages skipped: ${SKIP_REASONS[reason] ?? reason}`, count });
  }
  for (const [attribution, count] of Object.entries(summary?.pages_failed_by_attribution ?? {})) {
    if (count > 0) lines.push({ key: `failed:${attribution}`, label: `Pages not fetched: ${FAILURE_ATTRIBUTIONS[attribution] ?? attribution}`, count });
  }
  const notConcluded = summary?.crawl_limitations.link_checks_not_concluded ?? 0;
  if (notConcluded > 0) lines.push({ key: 'links', label: 'Link checks without a conclusion (restricted, rate limited, unreachable or not checked)', count: notConcluded });
  if (overview.run.sitemap_truncated) lines.push({ key: 'sitemap', label: 'Sitemap reading stopped at its size limit; not every listed URL was considered', count: null });
  if (summary && summary.site_findings_omitted > 0) {
    lines.push({ key: 'omitted', label: `Site-wide findings detected but not stored (${summary.site_findings_detected} detected, at most 1,000 kept)`, count: summary.site_findings_omitted });
  }
  return lines;
}

export type RuleGap = { ruleId: string; reason: string };

const GAP_REASONS: Record<string, string> = {
  insufficient_crawl_coverage: 'not every page of the website was crawled',
  incomplete_link_extraction: 'the links of some pages were not fully read',
  sitemap_truncated: 'the sitemap was only partly read',
  discovery_limit_reached: 'URL discovery reached its limit',
};

/** Site rules that did not run at all in this analysis, with the stored reason in plain language. */
export function rulesNotEvaluated(overview: AuditOverview): RuleGap[] {
  return Object.entries(overview.summary?.site_rule_coverage ?? {})
    .filter(([, coverage]) => coverage.status === 'not_evaluated')
    .map(([ruleId, coverage]) => ({ ruleId, reason: GAP_REASONS[coverage.reason ?? ''] ?? coverage.reason ?? 'reason not recorded' }))
    .sort((a, b) => a.ruleId.localeCompare(b.ruleId));
}
