import { PAGE_RULES } from './catalog/pageRules';
import { SITE_RULES } from './catalog/siteRules';
import type { RuleEntry } from './catalog/types';

/**
 * Plain-language context for each deterministic audit rule: the page rules, the site rules and the
 * homepage rules. The finding itself stores what was observed and the recommended fix; this explains
 * why the check exists and how strongly a finding of the rule is supported. Tests keep the catalog in
 * sync with the executed rule manifest and the homepage rules.
 */
export const RULE_CATALOG: Record<string, RuleEntry> = { ...PAGE_RULES, ...SITE_RULES };

export function ruleEntry(ruleId: string): RuleEntry | null {
  return Object.hasOwn(RULE_CATALOG, ruleId) ? RULE_CATALOG[ruleId] : null;
}

export function ruleName(ruleId: string): string | null {
  return ruleEntry(ruleId)?.name ?? null;
}

export function whyItMatters(ruleId: string): string | null {
  return ruleEntry(ruleId)?.whyItMatters ?? null;
}
