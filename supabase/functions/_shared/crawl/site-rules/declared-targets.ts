import { byUrl, Coverage, finding, headObserved, pageGate, type RuleText, scopeOf, sha256Hex, shownUrl, urlKey } from './common.ts';
import {
  checkProblem, describeProblem, inconclusiveReason, pageProblem, problemEvidence, type ProblemPolicy, type TargetProblem,
} from './target-problems.ts';
import type { RuleCoverage, SiteCheck, SiteFinding, SitePage, SiteRuleInput } from './types.ts';

// Canonical and hreflang targets, judged only from what this run observed with its own requests: a
// crawled page with a website-attributed availability finding, or a link check. The specific reason is
// kept (missing, restricted, temporary server error, redirect loop, other HTTP error) with a severity and
// remediation that fit it. External targets are never judged; unassessed or inconclusive ones are skipped.

// v2 (M4.5c review): specific target problems, severity and remediation per problem.
const CANONICAL: RuleText = {
  rule_id: 'canonical.points_to_non_200', rule_version: 2, category: 'canonical', severity: 'high',
  title: 'Canonical link points to an unavailable page',
  recommendation: 'Point the canonical link to the page that should be shown in search results and that answers normally.',
};
const CANONICAL_POLICY: ProblemPolicy = {
  missing: { severity: 'high', recommendation: 'Point the canonical link to an existing page that should appear in search results, or restore the missing page.' },
  redirect_loop: { severity: 'high', recommendation: 'Fix the redirect loop on the canonical target, or point the canonical link to the final page.' },
  restricted: { severity: 'medium', recommendation: 'A canonical target should be publicly accessible. Point the canonical link to a public page, or allow access to the target if it is meant to be public.' },
  http_error: { severity: 'medium', recommendation: 'Check how the server answers the canonical target and point the canonical link to a page that answers normally.' },
  server_error: { severity: 'low', recommendation: 'Check the server logs for the canonical target. If the error was temporary, run the analysis again to confirm.' },
};
const HREFLANG_INVALID: RuleText = {
  rule_id: 'international.hreflang_invalid', rule_version: 1, category: 'international', severity: 'low',
  title: 'Invalid hreflang declarations',
  recommendation: 'Use valid language (and optional region) codes such as "en" or "de-AT", or "x-default", with an absolute URL for each alternate.',
};
const HREFLANG_UNAVAILABLE: RuleText = {
  rule_id: 'international.hreflang_target_unavailable', rule_version: 2, category: 'international', severity: 'medium',
  title: 'hreflang alternate points to an unavailable page',
  recommendation: 'Point the alternate to the page in that language that answers normally, or remove the declaration.',
};
const HREFLANG_POLICY: ProblemPolicy = {
  missing: { severity: 'medium', recommendation: 'Point the alternate to the existing page in that language, or remove the declaration.' },
  redirect_loop: { severity: 'medium', recommendation: 'Fix the redirect loop on the alternate, or point the declaration to the final page.' },
  restricted: { severity: 'low', recommendation: 'Alternates should be publicly accessible. Allow access if the page is meant to be public, or remove the declaration.' },
  http_error: { severity: 'low', recommendation: 'Check how the server answers the alternate and point the declaration to a page that answers normally.' },
  server_error: { severity: 'low', recommendation: 'Check the server logs for the alternate. If the error was temporary, run the analysis again to confirm.' },
};
const HREFLANG_RETURN: RuleText = {
  rule_id: 'international.hreflang_missing_return_link', rule_version: 1, category: 'international', severity: 'low',
  title: 'hreflang alternate does not link back',
  recommendation: 'Add a matching hreflang link on the alternate page pointing back to this page; alternates should reference each other.',
};

type Output = { findings: SiteFinding[]; coverage: Record<string, RuleCoverage> };
type TargetStatus = { kind: 'ok' } | { kind: 'problem'; problem: TargetProblem } | { kind: 'skip'; reason: string };

export function targetLookup(input: SiteRuleInput) {
  const inScope = scopeOf(input.seed_url);
  const pages = new Map<string, SitePage>();
  for (const page of input.pages) for (const raw of [page.normalized_url, page.url]) {
    const key = urlKey(raw);
    if (key && !pages.has(key)) pages.set(key, page);
  }
  const checks = new Map<string, SiteCheck>();
  for (const check of input.checks) {
    const key = urlKey(check.url);
    if (key) checks.set(key, check);
  }
  const status = (raw: string): TargetStatus => {
    const key = urlKey(raw);
    if (!key || !inScope(key)) return { kind: 'skip', reason: 'external_target' };
    const page = pages.get(key);
    if (page) {
      const problem = pageProblem(page);
      if (problem) return { kind: 'problem', problem };
      if (pageGate(page) === null) return { kind: 'ok' };
    }
    const check = checks.get(key);
    if (check) {
      const problem = checkProblem(check);
      if (problem) return { kind: 'problem', problem };
      if (check.outcome === 'reachable' || check.outcome === 'redirected') return { kind: 'ok' };
      return { kind: 'skip', reason: inconclusiveReason(check) };
    }
    return { kind: 'skip', reason: page ? 'inconclusive_unconfirmed_status' : 'not_assessed' };
  };
  return { status, pageAt: (raw: string) => { const key = urlKey(raw); return key ? pages.get(key) ?? null : null; }, inScope };
}

export async function canonicalRule(input: SiteRuleInput, lookup = targetLookup(input)): Promise<Output> {
  const coverage = new Coverage();
  const findings: SiteFinding[] = [];
  for (const page of [...input.pages].sort(byUrl)) {
    if (pageGate(page) || page.canonical_kind !== 'other' || !page.canonical_url) continue;
    const target = lookup.status(page.canonical_url);
    if (target.kind === 'skip') {
      coverage.skip(target.reason);
      continue;
    }
    coverage.evaluated();
    if (target.kind === 'ok') continue;
    const policy = CANONICAL_POLICY[target.problem.kind];
    findings.push(finding({ ...CANONICAL, ...policy }, {
      subject: `canonical:${await sha256Hex(urlKey(page.canonical_url) ?? page.canonical_url)}`,
      description: `The canonical link of this page points to ${shownUrl(page.canonical_url)}, but ${describeProblem(target.problem)}.`,
      evidence: { canonical_url: shownUrl(page.canonical_url), ...problemEvidence(target.problem) },
      page_id: page.id, page_ids: [page.id],
    }));
  }
  return { findings, coverage: { [CANONICAL.rule_id]: coverage.result(findings.length) } };
}

/** The page's hreflang list is complete evidence: head read and the list not cut at its limit. */
const hreflangComplete = (page: SitePage) =>
  pageGate(page) === null && headObserved(page) && page.hreflang !== null && !page.truncated_fields.includes('hreflang');

export async function hreflangRules(input: SiteRuleInput, lookup = targetLookup(input)): Promise<Output> {
  const invalid = new Coverage();
  const unavailable = new Coverage();
  const returns = new Coverage();
  const findings: SiteFinding[] = [];
  for (const page of [...input.pages].sort(byUrl)) {
    if (pageGate(page) || !headObserved(page)) continue;
    invalid.evaluated();
    if (page.hreflang_invalid > 0) {
      findings.push(finding(HREFLANG_INVALID, { subject: 'hreflang:invalid',
        description: `${page.hreflang_invalid} hreflang declaration${page.hreflang_invalid === 1 ? ' has' : 's have'} an invalid language code or URL.`,
        evidence: { invalid_declarations: page.hreflang_invalid }, page_id: page.id, page_ids: [page.id] }));
    }
    if (!hreflangComplete(page)) {
      if ((page.hreflang ?? []).length > 0) returns.skip('page_incomplete');
      continue;
    }
    const self = new Set([urlKey(page.normalized_url), urlKey(page.url)].filter((key): key is string => key !== null));
    for (const alternate of page.hreflang ?? []) {
      const key = urlKey(alternate.href);
      if (!key || self.has(key)) continue;
      const target = lookup.status(alternate.href);
      if (target.kind === 'problem') {
        unavailable.evaluated();
        findings.push(finding({ ...HREFLANG_UNAVAILABLE, ...HREFLANG_POLICY[target.problem.kind] }, { subject: `alternate:${await sha256Hex(key)}`,
          description: `The ${alternate.hreflang} alternate ${shownUrl(alternate.href)} is not usable: ${describeProblem(target.problem)}.`,
          evidence: { hreflang: alternate.hreflang, alternate_url: shownUrl(alternate.href), ...problemEvidence(target.problem) },
          page_id: page.id, page_ids: [page.id] }));
        returns.skip(lookup.pageAt(alternate.href) ? 'alternate_incomplete' : 'alternate_not_crawled');
        continue;
      }
      if (target.kind === 'skip') unavailable.skip(target.reason);
      else unavailable.evaluated();
      if (target.kind === 'skip' && target.reason === 'external_target') {
        returns.skip('external_alternate');
        continue;
      }
      const other = lookup.pageAt(alternate.href);
      if (!other) {
        returns.skip('alternate_not_crawled');
        continue;
      }
      if (!hreflangComplete(other)) {
        returns.skip('alternate_incomplete');
        continue;
      }
      returns.evaluated();
      const linksBack = (other.hreflang ?? []).some((entry) => { const back = urlKey(entry.href); return back !== null && self.has(back); });
      if (linksBack) continue;
      findings.push(finding(HREFLANG_RETURN, { subject: `alternate:${await sha256Hex(key)}`,
        description: `This page declares ${shownUrl(alternate.href)} as its ${alternate.hreflang} alternate, but that page's hreflang links do not point back to this page.`,
        evidence: { hreflang: alternate.hreflang, alternate_url: shownUrl(alternate.href), alternate_declarations: (other.hreflang ?? []).length },
        page_id: page.id, page_ids: [page.id, other.id] }));
    }
  }
  const count = (rule: string) => findings.filter((f) => f.rule_id === rule).length;
  return { findings, coverage: {
    [HREFLANG_INVALID.rule_id]: invalid.result(count(HREFLANG_INVALID.rule_id)),
    [HREFLANG_UNAVAILABLE.rule_id]: unavailable.result(count(HREFLANG_UNAVAILABLE.rule_id)),
    [HREFLANG_RETURN.rule_id]: returns.result(count(HREFLANG_RETURN.rule_id)),
  } };
}
