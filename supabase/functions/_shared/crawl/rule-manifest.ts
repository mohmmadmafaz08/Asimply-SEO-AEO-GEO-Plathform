import { EXTRACTOR_VERSION } from './html/extract.ts';
import { PAGE_RULE_CATALOG } from './rules/engine.ts';
import { SITE_RULE_VERSIONS } from './site-rules/catalog.ts';

// The rules a site run executes, recorded before any rule runs (record_rule_manifest, start step), so a
// later comparison can tell "not found by the same rule" from "not evaluated" or "different rule version".

export type RuleManifest = { engine: 'v2'; extractor_version: string; rules: Record<string, number> };

export function buildRuleManifest(): RuleManifest {
  const rules: Record<string, number> = {};
  for (const rule of PAGE_RULE_CATALOG) rules[rule.id] = rule.version;
  for (const [id, version] of Object.entries(SITE_RULE_VERSIONS)) {
    if (rules[id] !== undefined) throw new Error(`Rule ${id} is defined as both a page rule and a site rule`);
    rules[id] = version;
  }
  return { engine: 'v2', extractor_version: EXTRACTOR_VERSION, rules };
}
