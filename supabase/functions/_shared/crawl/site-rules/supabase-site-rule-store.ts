import { z } from 'npm:zod@4.6.7';
import type { SiteRuleStore } from './types.ts';

// Service-role adapter for site_rule_input and save_site_findings. The snapshot is validated before the
// engine reads it; the caller's rpc() maps AT002 (run finished or not aggregating) to RunFinishedError.

type Rpc = (name: string, args: Record<string, unknown>) => Promise<unknown>;

const url = z.string().regex(/^https?:\/\//).max(2048);
const checkSchema = z.object({
  url, outcome: z.string().max(40).nullable(), error_code: z.string().max(64).nullable(),
  http_status: z.number().int().nullable(), final_url: url.nullable(), broken_via_redirect: z.boolean().nullable(),
});
const pageSchema = z.object({
  id: z.string().uuid(), url, normalized_url: url, fetch_status: z.enum(['fetched', 'failed']), http_status: z.number().int().nullable(),
  source: z.string().max(20), depth: z.number().int(), in_sitemap: z.boolean(), inlinks: z.number().int().nullable(),
  title: z.string().max(1000).nullable(), meta_description: z.string().max(2000).nullable(), canonical_url: url.nullable(),
  canonical_kind: z.string().max(20).nullable(), indexability: z.string().max(20).nullable(),
  hreflang: z.array(z.object({ hreflang: z.string().max(35), href: z.string().max(2048) })).max(200).nullable(),
  hreflang_invalid: z.number().int().min(0), content_hash: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
  simhash: z.string().regex(/^-?\d{1,20}$/).nullable(), word_count: z.number().int().min(0),
  extractor_version: z.string().max(20).nullable(), word_count_source: z.string().max(30).nullable(),
  truncated_fields: z.array(z.string().max(40)).max(50), signal_status: z.record(z.string(), z.string()),
  unavailable: z.string().max(80).nullable(),
});
const inputSchema = z.object({
  seed_url: url,
  pages: z.array(pageSchema).max(1000),
  checks: z.array(checkSchema).max(1000),
  link_targets: z.array(z.object({
    url, kind: z.enum(['check', 'robots', 'page']), check: checkSchema.nullable(), page_id: z.string().uuid().nullable().optional(),
    source_page_ids: z.array(z.string().uuid()).max(300), source_pages_total: z.number().int().min(0),
  })).max(2000),
  coverage: z.object({
    fetched: z.number().int(), failed: z.number().int(), pending: z.number().int(), leased: z.number().int(),
    skipped: z.record(z.string(), z.number().int()), partial: z.boolean().nullable().transform((value) => value === true),
    sitemap_truncated: z.boolean(), frontier_limit_reached: z.boolean(),
  }),
});

export function supabaseSiteRuleStore(rpc: Rpc): SiteRuleStore {
  return {
    async loadSiteRuleInput(runId) {
      return inputSchema.parse(await rpc('site_rule_input', { p_run_id: runId }));
    },
    async saveSiteFindings(runId, result) {
      return z.number().int().min(0).parse(await rpc('save_site_findings', {
        p_run_id: runId, p_findings: result.findings, p_coverage: result.coverage, p_totals: result.totals,
      }));
    },
  };
}
