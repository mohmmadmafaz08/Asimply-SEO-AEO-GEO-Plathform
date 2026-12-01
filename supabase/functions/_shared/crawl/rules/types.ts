// Page audit rules (engine v2, M4.5a). A rule reads only the stored page record, so the same record
// always gives the same findings, and a record can be re-evaluated later from the database.

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

export type RuleCategory =
  | 'availability' | 'metadata' | 'headings' | 'canonical' | 'structured_data' | 'content' | 'indexability';
export type RuleSeverity = 'critical' | 'high' | 'medium' | 'low';
export type SignalStatus = 'collected' | 'truncated' | 'unavailable' | 'not_checked';
/**
 * Who a finding is about: the website itself, the page rendering service, the crawler's own safety
 * policy (scope, addresses), or undetermined. Only website findings are website issues; the others
 * are analysis limitations, reported at low severity and counted separately.
 */
export type Attribution = 'website' | 'provider' | 'crawler_policy' | 'unknown';

/** The stored page fields the rules read (analysis_pages columns plus the structured data rows). */
export type PageRuleRecord = {
  fetch_status: string | null;
  fetch_error_code?: string | null;
  failure_attribution?: string | null;
  http_status: number | null;
  redirect_chain: ReadonlyArray<{ url: string; status: number }> | null;
  head_source: Readonly<Record<string, unknown>> | null;
  title: string | null;
  meta_description: string | null;
  canonical_url: string | null;
  canonical_kind: string | null;
  indexability_reasons: readonly string[] | null;
  h1_count: number | null;
  headings: ReadonlyArray<{ level: number; text: string }>;
  word_count: number;
  structured_data: ReadonlyArray<{ format: string; observed_in: string; parse_ok: boolean; error: string | null }>;
  content_stats: Readonly<Record<string, unknown>> | null;
  signal_status: Readonly<Record<string, string>> | null;
};

/** Facts about the page that are not part of its own record. */
export type RuleContext = {
  /** True only when a sitemap is known to list the URL; false when not listed or not known. */
  inSitemap: boolean;
};

/** What a rule observed: the page-specific explanation and the evidence behind it (website by default). */
export type RuleResult = {
  description: string;
  evidence: { [key: string]: Json };
  subject?: string | null;
  attribution?: Attribution;
};

export type PageRule = {
  id: string;
  version: number;
  category: RuleCategory;
  /** Severity when the finding is attributed to the website; any other attribution is reported as low. */
  severity: RuleSeverity;
  title: string;
  recommendation: string;
  evaluate: (record: PageRuleRecord, context: RuleContext) => RuleResult | null;
};

/** One finding as save_crawled_page stores it; the database adds the fingerprint. */
export type PageFinding = {
  rule_id: string;
  rule_version: number;
  category: RuleCategory;
  severity: RuleSeverity;
  title: string;
  description: string;
  recommendation: string;
  evidence: { [key: string]: Json };
  subject: string | null;
  attribution: Attribution;
};
