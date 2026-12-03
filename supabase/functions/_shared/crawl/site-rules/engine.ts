import { canonicalRule, hreflangRules, targetLookup } from './declared-targets.ts';
import { duplicateRules } from './duplicates.ts';
import { linkRules } from './links.ts';
import { orphanRule } from './orphans.ts';
import { type RuleCoverage, SITE_RULE_LIMITS, type SiteFinding, type SiteRuleInput, type SiteRuleResult } from './types.ts';

// Site rule engine (M4.5c): deterministic and versioned. Findings are ordered by severity, rule and
// subject; beyond the run's finding limit the lowest-ranked are left out and counted in coverage.

const RANK = { critical: 0, high: 1, medium: 2, low: 3 } as const;

function compare(a: SiteFinding, b: SiteFinding): number {
  return RANK[a.severity] - RANK[b.severity] || a.rule_id.localeCompare(b.rule_id)
    || (a.page_id ?? '').localeCompare(b.page_id ?? '') || a.subject.localeCompare(b.subject);
}

export async function evaluateSiteRules(input: SiteRuleInput): Promise<SiteRuleResult> {
  const lookup = targetLookup(input);
  const parts = [
    await duplicateRules(input.pages), await linkRules(input.link_targets, input.pages), await canonicalRule(input, lookup),
    await hreflangRules(input, lookup), orphanRule(input),
  ];
  const all = parts.flatMap((part) => part.findings).map((finding) => ({
    ...finding, page_ids: finding.page_ids.slice(0, SITE_RULE_LIMITS.maxPagesPerFinding),
  })).sort(compare);
  const coverage: Record<string, RuleCoverage> = Object.assign({}, ...parts.map((part) => part.coverage));
  const findings = all.slice(0, SITE_RULE_LIMITS.maxFindings);
  for (const dropped of all.slice(SITE_RULE_LIMITS.maxFindings)) {
    const entry = coverage[dropped.rule_id];
    entry.findings -= 1;
    entry.skipped.finding_limit = (entry.skipped.finding_limit ?? 0) + 1;
  }
  return { findings, coverage, totals: { detected: all.length, stored: findings.length, omitted: all.length - findings.length } };
}
