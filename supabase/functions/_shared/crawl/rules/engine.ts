import { availabilityRules } from './availability.ts';
import { canonicalRules } from './canonical.ts';
import { contentRules } from './content.ts';
import { headingRules } from './headings.ts';
import { metadataRules } from './metadata.ts';
import type { PageFinding, PageRule, PageRuleRecord, RuleContext } from './types.ts';

// The versioned page rule catalog, in reporting order. Deterministic code only: the same record and
// context always give the same findings. Texts are bounded to the analysis_findings column limits.

export const PAGE_RULE_CATALOG: readonly PageRule[] = [
  ...availabilityRules, ...metadataRules, ...headingRules, ...canonicalRules, ...contentRules,
];

const bounded = (value: string, max: number) => (value.length > max ? `${value.slice(0, max - 1)}…` : value);

export function evaluatePageRules(record: PageRuleRecord, context: RuleContext): PageFinding[] {
  return PAGE_RULE_CATALOG.flatMap((rule) => {
    const result = rule.evaluate(record, context);
    if (!result) return [];
    const attribution = result.attribution ?? 'website';
    return [{
      rule_id: rule.id,
      rule_version: rule.version,
      category: rule.category,
      // Provider, crawler-policy and undetermined findings never raise the website's issue severity.
      severity: attribution === 'website' ? rule.severity : 'low',
      attribution,
      title: bounded(rule.title, 200),
      description: bounded(result.description, 1000),
      recommendation: bounded(rule.recommendation, 1000),
      evidence: result.evidence,
      subject: result.subject ? bounded(result.subject, 500) : null,
    }];
  });
}
