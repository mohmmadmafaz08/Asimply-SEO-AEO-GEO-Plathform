import { byUrl, Coverage, finding, headObserved, pageGate, type RuleText, scopeOf, sha256Hex, shownUrl, urlKey } from './common.ts';
import type { RuleCoverage, SiteCheck, SiteFinding, SitePage, SiteRuleInput } from './types.ts';

// Canonical and hreflang targets, judged only from what this run observed: a crawled page with a
// confirmed (website-attributed) availability problem, or a link check confirmed broken. Targets outside
// the site are never judged; targets not crawled or checked, or checked without a conclusion, are skipped.

const CANONICAL: RuleText = {
  rule_id: 'canonical.points_to_non_200', rule_version: 1, category: 'canonical', severity: 'high',
  title: 'Canonical link points to an unavailable page',
  recommendation: 'Point the canonical link to the page that should be shown in search results and that answers normally, or restore the target page.',
};
const HREFLANG_INVALID: RuleText = {
  rule_id: 'international.hreflang_invalid', rule_version: 1, category: 'international', severity: 'low',
  title: 'Invalid hreflang declarations',
  recommendation: 'Use valid language (and optional region) codes such as "en" or "de-AT", or "x-default", with an absolute URL for each alternate.',
};
const HREFLANG_UNAVAILABLE: RuleText = {
  rule_id: 'international.hreflang_target_unavailable', rule_version: 1, category: 'international', severity: 'medium',
  title: 'hreflang alternate points to an unavailable page',
  recommendation: 'Point the alternate to the page in that language that answers normally, or remove the declaration.',
};
const HREFLANG_RETURN: RuleText = {
  rule_id: 'international.hreflang_missing_return_link', rule_version: 1, category: 'international', severity: 'low',
  title: 'hreflang alternate does not link back',
  recommendation: 'Add a matching hreflang link on the alternate page pointing back to this page; alternates should reference each other.',
};

type Output = { findings: SiteFinding[]; coverage: Record<string, RuleCoverage> };
type TargetStatus = { kind: 'ok' } | { kind: 'unavailable'; detail: string } | { kind: 'skip'; reason: string };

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
    if (page?.unavailable) return { kind: 'unavailable', detail: `${page.unavailable} (HTTP ${page.http_status ?? 'n/a'})` };
    if (page && pageGate(page) === null) return { kind: 'ok' };
    const check = checks.get(key);
    if (check?.outcome === 'confirmed_broken') return { kind: 'unavailable', detail: `HTTP ${check.http_status} on two checks` };
    if (check && (check.outcome === 'reachable' || check.outcome === 'redirected')) return { kind: 'ok' };
    return { kind: 'skip', reason: page || check ? 'inconclusive' : 'not_assessed' };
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
    findings.push(finding(CANONICAL, {
      subject: `canonical:${await sha256Hex(urlKey(page.canonical_url) ?? page.canonical_url)}`,
      description: `The canonical link of this page points to ${shownUrl(page.canonical_url)}, which is unavailable: ${target.detail}.`,
      evidence: { canonical_url: shownUrl(page.canonical_url), target_problem: target.detail },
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
      if (target.kind === 'unavailable') {
        unavailable.evaluated();
        findings.push(finding(HREFLANG_UNAVAILABLE, { subject: `alternate:${await sha256Hex(key)}`,
          description: `The ${alternate.hreflang} alternate ${shownUrl(alternate.href)} is unavailable: ${target.detail}.`,
          evidence: { hreflang: alternate.hreflang, alternate_url: shownUrl(alternate.href), target_problem: target.detail },
          page_id: page.id, page_ids: [page.id] }));
        returns.skip('alternate_not_crawled');
        continue;
      }
      if (target.kind === 'skip') unavailable.skip(target.reason);
      else unavailable.evaluated();
      const other = target.kind === 'skip' && target.reason === 'external_target' ? null : lookup.pageAt(alternate.href);
      if (target.kind === 'skip' && target.reason === 'external_target') {
        returns.skip('external_alternate');
        continue;
      }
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
