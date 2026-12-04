// Synthetic site-run overview for rendering and layout tests only (never app code, never the database).
import type { AuditOverview } from '../../src/lib/api/auditSchemas.ts';
import { PROJECT_ID, LATEST_RUN } from './audit-fixtures.ts';
import { fixtureRpc } from './audit-rpc.ts';

export function siteOverview(): AuditOverview {
  const base = fixtureRpc('audit_run_overview', { p_project_id: PROJECT_ID, p_run_id: LATEST_RUN }) as AuditOverview;
  return {
    ...base,
    run: { ...base.run, scope: 'site', partial: true, robots_status: 'found', sitemap_urls_found: 120, sitemap_truncated: true },
    counts: { ...base.counts, limitations: 2, page_findings: 5, site_findings: 3 },
    pages: { total: 12, fetched: 11, failed: 1, by_status_class: { '2xx': 9, '4xx': 1, failed: 1, '3xx': 1 },
      by_indexability: { indexable: 8, non_indexable: 2, not_collected: 2 }, by_indexability_reason: { noindex_header: 2 },
      by_canonical_kind: { self: 10 }, in_sitemap: 9 },
    link_targets: { total: 40, checked: 35, unchecked: 5, by_outcome: { reachable: 30, confirmed_broken: 2, access_restricted: 3, budget_skipped: 5 } },
    summary: {
      pages_fetched: 11, pages_failed: 1, pages_skipped: 4, page_findings: 5, pages_failed_by_attribution: { provider: 1 },
      site_findings_stored: 3, site_findings_omitted: 2, site_findings_detected: 5, limitations_total: 2,
      site_rule_coverage: {
        'links.orphan_in_sitemap': { status: 'not_evaluated', reason: 'insufficient_crawl_coverage', evaluated: 0, findings: 0, skipped: {} },
        'content.duplicate': { status: 'evaluated', evaluated: 11, findings: 0, skipped: {} },
      },
      crawl_limitations: { partial: true, skipped_by_reason: { limit: 3, robots: 1 }, link_checks_not_concluded: 8 },
      link_targets_eligible: 40, link_targets_planned: 40, broken_links: 2, broken_link_source_pages: 3, redirected_links: 0, duplicate_groups: 0,
    },
  };
}
