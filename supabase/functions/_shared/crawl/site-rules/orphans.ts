import { byUrl, Coverage, finding, pageGate, type RuleText, shownUrl } from './common.ts';
import type { RuleCoverage, SiteFinding, SiteRuleInput } from './types.ts';

// Potential orphan pages: listed in a sitemap read in this run, yet no other fetched page of the run links
// to them. Inlinks are crawl-scoped, so the rule runs only when the crawl reached every in-scope URL it
// discovered (nothing left for page, budget, time, step or depth limits, provider failures or open leases,
// and no failed page whose links are unknown). Even then it is a candidate, never a definitive orphan.

const ORPHAN: RuleText = {
  rule_id: 'links.orphan_in_sitemap', rule_version: 1, category: 'links', severity: 'low',
  title: 'Sitemap page with no internal links found',
  recommendation: 'If the page matters, link to it from related pages or navigation. If it should no longer be listed, remove it from the sitemap.',
};

/** Frontier skip reasons that mean in-scope pages were discovered but not crawled. */
const COVERAGE_GAPS = ['limit', 'budget', 'time_limit', 'step_limit', 'provider_unavailable', 'not_completed', 'lease_expired', 'depth'];

export function orphanRule(input: SiteRuleInput): { findings: SiteFinding[]; coverage: Record<string, RuleCoverage> } {
  const coverage = new Coverage();
  const { coverage: crawl } = input;
  const gaps = COVERAGE_GAPS.reduce((sum, reason) => sum + (crawl.skipped[reason] ?? 0), 0) + crawl.pending + crawl.leased;
  if (gaps > 0 || crawl.failed > 0) {
    coverage.notEvaluated('insufficient_crawl_coverage');
    coverage.skip('uncrawled_urls', gaps);
    coverage.skip('failed_pages', crawl.failed);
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
