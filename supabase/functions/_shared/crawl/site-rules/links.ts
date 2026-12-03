import { Coverage, finding, type RuleText, sha256Hex, shownUrl } from './common.ts';
import { describeProblem, pageProblem, problemEvidence, type ProblemPolicy } from './target-problems.ts';
import type { RuleCoverage, SiteFinding, SiteLinkTarget, SitePage } from './types.ts';

// Link findings from persisted link-check evidence (M4.5b) and robots decisions; no request is made.
// Only confirmed_broken (two 404/410 observations at least 30 s apart, same destination) is a broken
// link. Rate limits, timeouts, DNS failures, restricted access and unchecked targets never are.

const BROKEN: RuleText = {
  rule_id: 'links.internal.broken', rule_version: 1, category: 'links', severity: 'high', title: 'Internal link to a missing page',
  recommendation: 'Update or remove the links on the listed pages, or restore the page. If it moved, redirect the old URL permanently to its new address.',
};
const VIA_REDIRECT: RuleText = {
  rule_id: 'links.internal.redirects_to_broken', rule_version: 1, category: 'links', severity: 'high',
  title: 'Internal link redirects to a missing page',
  recommendation: 'Point the links directly at a page that exists, and fix or remove the redirect that leads to the missing page.',
};
const REDIRECTED: RuleText = {
  rule_id: 'links.internal.redirected', rule_version: 1, category: 'links', severity: 'low', title: 'Internal link points to a redirect',
  recommendation: 'Update the links on the listed pages to point directly at the final URL. Redirects work, but direct links avoid an extra request.',
};
const ROBOTS: RuleText = {
  rule_id: 'indexability.blocked_by_robots_but_linked', rule_version: 1, category: 'indexability', severity: 'medium',
  title: 'Internal links point to a page blocked by robots.txt',
  recommendation: 'If the page should be found by search engines, allow it in robots.txt. If blocking is intentional, consider whether the links are needed.',
};

// A crawled page of the run whose own-request status showed a problem: its referring pages are named,
// as one observation. It is never a confirmed broken link (that needs two checks 30 s apart).
const TO_UNAVAILABLE: RuleText = {
  rule_id: 'links.internal.to_unavailable_page', rule_version: 1, category: 'links', severity: 'medium',
  title: 'Internal links point to a page that answered with an error',
  recommendation: 'Check the page and the links on the listed pages. Restore the page or update the links if it was removed.',
};
const TO_UNAVAILABLE_POLICY: ProblemPolicy = {
  missing: { severity: 'medium', recommendation: 'Restore the page, or update or remove the links on the listed pages. If the page moved, redirect the old URL permanently.' },
  redirect_loop: { severity: 'medium', recommendation: 'Fix the redirect loop, or point the links on the listed pages to the final page.' },
  restricted: { severity: 'low', recommendation: 'If the page is meant to be public, allow access; if it is private on purpose, consider whether public pages should link to it.' },
  http_error: { severity: 'low', recommendation: 'Check how the server answers this URL; if the page should be reachable, fix the response, otherwise update the links.' },
  server_error: { severity: 'low', recommendation: 'Check the server logs for this URL. If the error was temporary, run the analysis again to confirm.' },
};

type Output = { findings: SiteFinding[]; coverage: Record<string, RuleCoverage> };

const linkingText = (target: SiteLinkTarget) =>
  `${target.source_pages_total} crawled page${target.source_pages_total === 1 ? '' : 's'} link${target.source_pages_total === 1 ? 's' : ''} to it`;

export async function linkRules(targets: SiteLinkTarget[], pages: SitePage[] = []): Promise<Output> {
  const brokenCoverage = new Coverage();
  const redirectedCoverage = new Coverage();
  const robotsCoverage = new Coverage();
  const unavailableCoverage = new Coverage();
  const pagesById = new Map(pages.map((page) => [page.id, page]));
  const findings: SiteFinding[] = [];
  const ordered = [...targets].sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
  for (const target of ordered) {
    const subject = `url:${await sha256Hex(target.url)}`;
    const base = { subject, page_id: null, page_ids: target.source_page_ids };
    const evidenceBase = { target_url: shownUrl(target.url), source_pages_total: target.source_pages_total };
    if (target.kind === 'page') {
      const page = target.page_id ? pagesById.get(target.page_id) : undefined;
      const problem = page ? pageProblem(page) : null;
      if (!problem) {
        unavailableCoverage.skip('unconfirmed_status');
        continue;
      }
      unavailableCoverage.evaluated();
      findings.push(finding({ ...TO_UNAVAILABLE, ...TO_UNAVAILABLE_POLICY[problem.kind] }, { ...base,
        description: `${shownUrl(target.url)} was crawled and ${describeProblem(problem)}; ${linkingText(target)}.`,
        evidence: { ...evidenceBase, ...problemEvidence(problem) } }));
      continue;
    }
    if (target.kind === 'robots') {
      robotsCoverage.evaluated();
      findings.push(finding(ROBOTS, { ...base,
        description: `${shownUrl(target.url)} is disallowed by robots.txt, and ${linkingText(target)}. This can be intentional, for example for account or cart pages.`,
        evidence: evidenceBase }));
      continue;
    }
    const check = target.check;
    brokenCoverage.evaluated();
    redirectedCoverage.evaluated();
    if (check?.outcome === 'confirmed_broken') {
      const viaRedirect = check.broken_via_redirect === true;
      findings.push(finding(viaRedirect ? VIA_REDIRECT : BROKEN, { ...base,
        description: viaRedirect
          ? `${shownUrl(target.url)} redirects to ${shownUrl(check.final_url ?? target.url)}, which answered HTTP ${check.http_status} on two checks at least 30 seconds apart; ${linkingText(target)}.`
          : `${shownUrl(target.url)} answered HTTP ${check.http_status} on two checks at least 30 seconds apart; ${linkingText(target)}.`,
        evidence: { ...evidenceBase, http_status: check.http_status, final_url: check.final_url ? shownUrl(check.final_url) : null,
          observations: 2, via_redirect: viaRedirect } }));
    } else if (check?.outcome === 'redirected') {
      findings.push(finding(REDIRECTED, { ...base,
        description: `${shownUrl(target.url)} redirects to ${shownUrl(check.final_url ?? target.url)}; ${linkingText(target)}.`,
        evidence: { ...evidenceBase, final_url: check.final_url ? shownUrl(check.final_url) : null } }));
    } else {
      brokenCoverage.skip(check?.outcome === 'reachable' ? 'reachable' : 'not_confirmed');
    }
  }
  const count = (rules: string[]) => findings.filter((f) => rules.includes(f.rule_id)).length;
  const broken = brokenCoverage.result(count([BROKEN.rule_id, VIA_REDIRECT.rule_id]));
  return {
    findings,
    coverage: {
      [BROKEN.rule_id]: { ...broken, findings: count([BROKEN.rule_id]) },
      [VIA_REDIRECT.rule_id]: { ...broken, findings: count([VIA_REDIRECT.rule_id]) },
      [REDIRECTED.rule_id]: redirectedCoverage.result(count([REDIRECTED.rule_id])),
      [ROBOTS.rule_id]: robotsCoverage.result(count([ROBOTS.rule_id])),
      [TO_UNAVAILABLE.rule_id]: unavailableCoverage.result(count([TO_UNAVAILABLE.rule_id])),
    },
  };
}
