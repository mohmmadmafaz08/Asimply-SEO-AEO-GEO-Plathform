import { createCrawlScope } from '../scope.ts';
import { normalizeUrl } from '../url-normalize.ts';
import { redactUrl } from '../url-redact.ts';
import { SITE_RULE_VERSIONS } from './catalog.ts';
import type { RuleCoverage, SiteFinding, SitePage } from './types.ts';

// Shared helpers for site rules: stable subjects, comparable keys, evidence gates and coverage.

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Comparison form of a title or description: Unicode-normalized, whitespace collapsed, case folded. */
export const normalizeText = (value: string) => value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

/** Normalized URL for matching pages, checks and declared targets; null when not a valid http(s) URL. */
export function urlKey(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const result = normalizeUrl(raw);
  return result.ok ? result.normalizedUrl : null;
}

/** URL shown in evidence: sensitive query values redacted. */
export const shownUrl = (raw: string) => redactUrl(raw);

export function scopeOf(seedUrl: string): (url: string) => boolean {
  const scope = createCrawlScope(seedUrl);
  return (url) => {
    const decision = scope.classify(url).decision;
    return decision === 'eligible' || decision === 'non_html';
  };
}

/** Why a page cannot be used by a rule that needs a fetched 2xx page, or null. */
export function pageGate(page: SitePage): string | null {
  if (page.fetch_status !== 'fetched') return 'not_fetched';
  if (page.http_status === null || page.http_status < 200 || page.http_status >= 300) return 'http_error';
  return null;
}

export const headObserved = (page: SitePage) =>
  page.signal_status.rendered_head === 'collected' || page.signal_status.rendered_head === 'truncated';

/** Pages whose duplicates are expected: excluded from duplicate comparisons. */
export function duplicateExclusion(page: SitePage): string | null {
  if (page.indexability === 'non_indexable') return 'non_indexable';
  if (page.canonical_kind === 'other') return 'canonicalized';
  return null;
}

export class Coverage {
  private readonly entry: RuleCoverage = { status: 'evaluated', evaluated: 0, findings: 0, skipped: {} };
  evaluated(count = 1): void {
    this.entry.evaluated += count;
  }
  skip(reason: string, count = 1): void {
    this.entry.skipped[reason] = (this.entry.skipped[reason] ?? 0) + count;
  }
  notEvaluated(reason: string): void {
    Object.assign(this.entry, { status: 'not_evaluated', reason });
  }
  result(findings: number): RuleCoverage {
    return { ...this.entry, findings, skipped: { ...this.entry.skipped } };
  }
}

export type RuleText = Pick<SiteFinding, 'rule_id' | 'rule_version' | 'category' | 'severity' | 'title' | 'recommendation'>;

export function finding(rule: RuleText, parts: Pick<SiteFinding, 'description' | 'evidence' | 'subject' | 'page_id' | 'page_ids'>): SiteFinding {
  // The run's rule manifest is built from the catalog: a rule that disagrees with it must not be stored.
  if (SITE_RULE_VERSIONS[rule.rule_id] !== rule.rule_version) {
    throw new Error(`Site rule ${rule.rule_id} v${rule.rule_version} is not in the rule catalog`);
  }
  return { ...rule, ...parts, attribution: 'website', page_ids: [...new Set(parts.page_ids)].sort() };
}

/** Pages listed in evidence: URL and id, bounded. */
export const memberEvidence = (pages: SitePage[], max: number) =>
  pages.slice(0, max).map((page) => shownUrl(page.url));

export const byUrl = (a: SitePage, b: SitePage) => (a.normalized_url < b.normalized_url ? -1 : a.normalized_url > b.normalized_url ? 1 : 0);
