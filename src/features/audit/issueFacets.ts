import type { AuditFacets, AuditOverview } from '@/src/lib/api/auditSchemas';
import { LIMITATION_ATTRIBUTIONS } from './model';
import { ruleName } from './ruleCatalog';

// Display helpers over the server's exact facet counts (audit_finding_facets). Nothing here counts rows itself.

export type SourceCounts = { website: number; limitations: number; all: number };

/**
 * Counts for the source switch. The attribution facet is disjunctive (it ignores the source filter), so the three
 * options show what each choice would list under the other filters.
 */
export function sourceCounts(facets: Pick<AuditFacets, 'by_attribution'>): SourceCounts {
  const website = facets.by_attribution.website ?? 0;
  const limitations = LIMITATION_ATTRIBUTIONS.reduce((sum, attribution) => sum + (facets.by_attribution[attribution] ?? 0), 0);
  return { website, limitations, all: website + limitations };
}

export type RuleOption = { id: string; name: string; count: number };

/**
 * Rules for the rule filter: every rule with matching findings, plus selected rules (even at zero, so they can be
 * cleared). Most findings first, then by name.
 */
export function ruleOptions(byRule: Record<string, number>, selected: string[]): RuleOption[] {
  const ids = new Set([...Object.keys(byRule).filter((id) => (byRule[id] ?? 0) > 0), ...selected]);
  return [...ids]
    .map((id) => ({ id, name: ruleName(id) ?? id, count: byRule[id] ?? 0 }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'en'));
}

export type StoredCounts = { website: number; limitations: number; omitted: number; detected: number | null };

/** Stored findings by source, and site-wide findings detected but not stored (the per-run storage limit). */
export function storedCounts(overview: AuditOverview): StoredCounts {
  const summary = overview.summary;
  return {
    website: overview.counts.website_findings,
    limitations: overview.counts.limitations,
    omitted: summary?.site_findings_omitted ?? 0,
    detected: summary ? summary.site_findings_detected : null,
  };
}
