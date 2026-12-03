import { byUrl, Coverage, finding, pageGate, type RuleText, shownUrl } from './common.ts';
import type { RuleCoverage, SiteFinding, SiteRuleInput } from './types.ts';

// Potential orphan pages: listed in a sitemap read in this run, yet no other fetched page of the run links
// to them. Inlinks are crawl-scoped, so the rule runs only when the crawl reached every in-scope URL it
// discovered (nothing left for page, budget, time, step or depth limits, provider failures or open leases,
// and no failed page whose links are unknown). Even then it is a candidate, never a definitive orphan.

// v2 (M4.5c review): also requires complete outgoing-link extraction on every fetched 2xx page, a
// complete sitemap read and a frontier below its URL limit; pages blocked by robots.txt are recorded.
const ORPHAN: RuleText = {
  rule_id: 'links.orphan_in_sitemap', rule_version: 2, category: 'links', severity: 'low',
  title: 'Sitemap page with no internal links found',
  recommendation: 'If the page matters, link to it from related pages or navigation. If it should no longer be listed, remove it from the sitemap.',
};

/** Frontier skip reasons that mean in-scope pages were discovered but not crawled. */
const COVERAGE_GAPS = ['limit', 'budget', 'time_limit', 'step_limit', 'provider_unavailable', 'not_completed', 'lease_expired', 'depth'];

/** Why the run's evidence cannot support orphan candidates, or null. Counts are recorded in coverage. */
function coverageGap(input: SiteRuleInput, coverage: Coverage): string | null {
  const { coverage: crawl } = input;
  // Robots-blocked pages are not read by search engines either, so links in them do not make a page
  // discoverable; they are recorded, not treated as a gap.
  if (crawl.skipped.robots) coverage.skip('robots_blocked_pages_not_read', crawl.skipped.robots);
  const gaps = COVERAGE_GAPS.reduce((sum, reason) => sum + (crawl.skipped[reason] ?? 0), 0) + crawl.pending + crawl.leased;
  if (gaps > 0 || crawl.failed > 0) {
    coverage.skip('uncrawled_urls', gaps);
    coverage.skip('failed_pages', crawl.failed);
    return 'insufficient_crawl_coverage';
  }
  // Inlinks come from extracted links: a page whose links were not fully extracted may link anywhere.
  const incomplete = input.pages.filter((page) => pageGate(page) === null && page.signal_status.links !== 'collected').length;
  if (incomplete > 0) {
    coverage.skip('pages_with_incomplete_links', incomplete);
    return 'incomplete_link_extraction';
  }
  if (crawl.sitemap_truncated) return 'sitemap_truncated';
  if (crawl.frontier_limit_reached) return 'discovery_limit_reached';
  return null;
}

export function orphanRule(input: SiteRuleInput): { findings: SiteFinding[]; coverage: Record<string, RuleCoverage> } {
  const coverage = new Coverage();
  const { coverage: crawl } = input;
  const gap = coverageGap(input, coverage);
  if (gap) {
    coverage.notEvaluated(gap);
    return { findings: [], coverage: { [ORPHAN.rule_id]: coverage.result(0) } };
  }
  const findings: SiteFinding[] = [];
  for (const page of [...input.pages].sort(byUrl)) {
    if (pageGate(page) || !page.in_sitemap) continue;
    if (page.source === 'seed') {
      coverage.skip('seed');
      continue;
    }
    if (page.inlinks === null) {
      coverage.skip('inlinks_not_calculated');
      continue;
    }
    coverage.evaluated();
    if (page.inlinks > 0) continue;
    findings.push(finding(ORPHAN, {
      subject: 'orphan',
      description: `A sitemap lists ${shownUrl(page.url)}, but no other crawled page links to it. This crawl reached every page it discovered, but links from pages it could not discover are unknown, so this is a potential orphan page, not a certainty.`,
      evidence: { heuristic: true, in_sitemap: true, inlinks_crawl_scoped: 0, pages_crawled: crawl.fetched },
      page_id: page.id, page_ids: [page.id],
    }));
  }
  return { findings, coverage: { [ORPHAN.rule_id]: coverage.result(findings.length) } };
}
