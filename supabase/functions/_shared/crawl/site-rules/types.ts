// Site-wide audit rules (M4.5c). The engine reads one bounded snapshot of the run (site_rule_input)
// and returns findings and per-rule coverage; it makes no network request and has no other input,
// so the same snapshot always gives the same result.

import type { Json, RuleSeverity } from '../rules/types.ts';

export type SitePage = {
  id: string;
  url: string;
  normalized_url: string;
  fetch_status: 'fetched' | 'failed';
  http_status: number | null;
  source: string;
  depth: number;
  in_sitemap: boolean;
  /** Distinct fetched pages of the run linking here (crawl-scoped); null when not calculated. */
  inlinks: number | null;
  title: string | null;
  meta_description: string | null;
  canonical_url: string | null;
  canonical_kind: string | null;
  indexability: string | null;
  hreflang: Array<{ hreflang: string; href: string }> | null;
  hreflang_invalid: number;
  content_hash: string | null;
  simhash: string | null;
  word_count: number;
  extractor_version: string | null;
  word_count_source: string | null;
  truncated_fields: string[];
  signal_status: Record<string, string>;
  /** Rule id of a website-attributed (confirmed) availability finding of this page, else null. */
  unavailable: string | null;
};

/** One link-check result (analysis_url_checks), for canonical and hreflang lookups. */
export type SiteCheck = {
  url: string;
  outcome: string | null;
  error_code: string | null;
  http_status: number | null;
  final_url: string | null;
  broken_via_redirect: boolean | null;
};

/**
 * An internal link target and the fetched pages linking to it: a link-checked URL (check), a URL
 * blocked by robots.txt (robots), or a crawled page of the run with an observed availability problem
 * (page, with page_id).
 */
export type SiteLinkTarget = {
  url: string;
  kind: 'check' | 'robots' | 'page';
  check: SiteCheck | null;
  page_id?: string | null;
  source_page_ids: string[];
  source_pages_total: number;
};

export type SiteCoverageInput = {
  fetched: number;
  failed: number;
  pending: number;
  leased: number;
  skipped: Record<string, number>;
  partial: boolean;
  /** Sitemap reading stopped at a discovery limit (files, URLs, bytes or time). */
  sitemap_truncated: boolean;
  /** The frontier reached its URL limit, so later discovered URLs were not recorded. */
  frontier_limit_reached: boolean;
};

export type SiteRuleInput = {
  seed_url: string;
  pages: SitePage[];
  checks: SiteCheck[];
  link_targets: SiteLinkTarget[];
  coverage: SiteCoverageInput;
};

export type SiteFinding = {
  rule_id: string;
  rule_version: number;
  category: 'metadata' | 'content' | 'links' | 'canonical' | 'indexability' | 'international';
  severity: RuleSeverity;
  title: string;
  description: string;
  recommendation: string;
  evidence: { [key: string]: Json };
  /** Stable identity of the issue within the run (with rule id and page, the fingerprint). */
  subject: string;
  attribution: 'website';
  /** The page the finding is about, when it concerns one page; null for groups and link targets. */
  page_id: string | null;
  /** Every affected page (group members, or the pages linking to a target). */
  page_ids: string[];
};

export type RuleCoverage = {
  status: 'evaluated' | 'not_evaluated';
  /** Why the rule was not evaluated at all (for example insufficient crawl coverage). */
  reason?: string;
  /** Items the rule could judge (pages, groups or targets). */
  evaluated: number;
  findings: number;
  /** Items left out, by reason (missing or truncated evidence, external targets, inconclusive checks). */
  skipped: Record<string, number>;
};

/** Site findings detected, stored (at most the limit) and omitted by the limit: detected = stored + omitted. */
export type SiteFindingTotals = { detected: number; stored: number; omitted: number };

export type SiteRuleResult = { findings: SiteFinding[]; coverage: Record<string, RuleCoverage>; totals: SiteFindingTotals };

export interface SiteRuleStore {
  /** The run's snapshot for the engine (stage aggregating; calculates crawl-scoped inlinks first). */
  loadSiteRuleInput(runId: string): Promise<SiteRuleInput>;
  /** Stores findings, affected pages and coverage once; returns the number of findings inserted now. */
  saveSiteFindings(runId: string, result: SiteRuleResult): Promise<number>;
}

/** Findings per run and affected pages per finding are bounded (save_site_findings enforces the same). */
export const SITE_RULE_LIMITS = { maxFindings: 1000, maxPagesPerFinding: 300, maxEvidenceMembers: 50 } as const;
