/**
 * Plain-language context for one rule. How strongly a finding of the rule is supported (its evidence level) is derived
 * on the server from audit_internal.rule_levels, the finding's attribution and its recorded observations.
 */
export type RuleEntry = {
  name: string;
  whyItMatters: string;
};
