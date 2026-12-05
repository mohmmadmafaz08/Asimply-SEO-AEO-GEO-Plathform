import { z } from 'zod';
import { uuidSchema } from './workspaceDataSchema';

// Response contracts of the server-side audit queries (public.audit_* RPCs, M4.6). Every response is
// validated before it reaches a component; anything unexpected is an error, never rendered.

export const severitySchema = z.enum(['critical', 'high', 'medium', 'low']);
export const categorySchema = z.enum([
  'availability', 'metadata', 'headings', 'links', 'content', 'indexability', 'canonical', 'structured_data', 'international',
]);
export const attributionSchema = z.enum(['website', 'provider', 'crawler_policy', 'unknown']);
export type FindingSeverity = z.infer<typeof severitySchema>;
export type FindingCategory = z.infer<typeof categorySchema>;
export type FindingAttribution = z.infer<typeof attributionSchema>;
/** Derived on the server (audit_internal.rule_levels + attribution + recorded observations). */
export const evidenceLevelSchema = z.enum(['confirmed', 'observed', 'advisory', 'limitation', 'unrated']);
export type EvidenceLevel = z.infer<typeof evidenceLevelSchema>;

export const count = z.number().int().nonnegative();
export const counts = z.record(z.string(), count);
const fetchStatus = z.enum(['fetched', 'failed']);
const indexabilitySchema = z.enum(['indexable', 'non_indexable', 'unknown', 'not_collected']);
/** Stored indexability reasons (noindex_meta_rendered, noindex_header, canonical_points_elsewhere, http_status_404, ...). */
const reasons = z.array(z.string().max(64)).max(20).nullable();

/** 'live' while a run is active: rows can still change, so totals and page counts are not stable. */
export const snapshotSchema = z.enum(['final', 'live']);
export type Snapshot = z.infer<typeof snapshotSchema>;

export function listSchema<T extends z.ZodType>(item: T) {
  return z.object({
    status: z.literal('ok'),
    snapshot: snapshotSchema.default('final'),
    items: z.array(item).max(100),
    total: count,
    returned: count,
    has_more: z.boolean(),
    next_cursor: z.string().max(400).nullable(),
    limit: z.number().int().min(1).max(100),
  });
}

export const pageRefSchema = z.object({ id: uuidSchema, url: z.string(), http_status: z.number().int().nullable(), fetch_status: fetchStatus });

export const findingItemSchema = z.object({
  id: uuidSchema,
  rule_id: z.string(),
  rule_version: z.number().int(),
  category: categorySchema,
  severity: severitySchema,
  title: z.string(),
  description: z.string(),
  recommendation: z.string(),
  attribution: attributionSchema,
  origin: z.enum(['page_rule', 'site_rule']),
  scope: z.enum(['page', 'site']),
  evidence_level: evidenceLevelSchema,
  page: pageRefSchema.nullable(),
  affected_pages: count,
  detected_at: z.string(),
});
export const findingListSchema = listSchema(findingItemSchema);
/** Detail: the same fields plus the masked evidence (stored at most 32 KB; every URL inside masked at write time). */
export const findingDetailSchema = z.object({ status: z.literal('ok'), finding: findingItemSchema.extend({ evidence: z.unknown() }) });

export const affectedPageSchema = z.object({
  id: uuidSchema, url: z.string(), http_status: z.number().int().nullable(), fetch_status: fetchStatus, title: z.string().nullable(),
});
export const affectedPageListSchema = listSchema(affectedPageSchema);

export const facetsSchema = z.object({
  status: z.literal('ok'), snapshot: snapshotSchema.default('final'), total: count, by_severity: counts, by_category: counts, by_attribution: counts, by_origin: counts, by_rule: counts,
  by_evidence_level: counts,
});

export const pageItemSchema = z.object({
  id: uuidSchema,
  url: z.string(),
  final_url: z.string().nullable(),
  http_status: z.number().int().nullable(),
  fetch_status: fetchStatus,
  title: z.string().nullable(),
  indexability: indexabilitySchema,
  indexability_reasons: reasons,
  word_count: z.number().int(),
  depth: z.number().int().nullable(),
  in_sitemap: z.boolean(),
  internal_link_count: z.number().int(),
  external_link_count: z.number().int(),
  fetched_at: z.string(),
  findings: count,
  site_findings: count,
});
export const pageListSchema = listSchema(pageItemSchema);

const signalState = z.enum(['collected', 'truncated', 'unavailable', 'not_checked']);
export const pageDetailSchema = z.object({
  status: z.literal('ok'),
  page: z.object({
    id: uuidSchema,
    url: z.string(),
    final_url: z.string().nullable(),
    http_status: z.number().int().nullable(),
    fetch_status: fetchStatus,
    fetch_error_code: z.string().nullable(),
    failure_attribution: z.string().nullable(),
    title: z.string().nullable(),
    meta_description: z.string().nullable(),
    headings: z.array(z.object({ level: z.number().int().min(1).max(6), text: z.string() })),
    internal_link_count: z.number().int(),
    external_link_count: z.number().int(),
    word_count: z.number().int(),
    word_count_source: z.string().nullable(),
    canonical_url: z.string().nullable(),
    canonical_kind: z.string().nullable(),
    indexability: z.string().nullable(),
    indexability_reasons: reasons,
    h1_count: z.number().int().nullable(),
    lang: z.string().nullable(),
    depth: z.number().int().nullable(),
    inlinks_internal: z.number().int().nullable(),
    signal_status: z.record(z.string(), signalState).nullable(),
    in_sitemap: z.boolean(),
    fetched_at: z.string(),
    /** Masked hops of our own request; null when not collected. */
    redirect_chain: z.array(z.object({ url: z.string(), status: z.number().int().nullable() })).max(20).nullable(),
    /** First 50 masked alternates (query values and token-like segments replaced; implausible codes as ***); null: none declared. */
    hreflang: z.array(z.object({ hreflang: z.string(), href: z.string().nullable() })).max(50).nullable(),
    /** Alternates stored (at most 200) and declarations the extractor rejected (not stored). */
    hreflang_total: count.nullable(),
    hreflang_invalid: count.nullable(),
    /** Allowlisted schema.org type names only; others are counted in structured_data_types_unrecognized, never shown. */
    structured_data_types: z.array(z.string()).max(50).nullable(),
    structured_data_types_unrecognized: count.nullable(),
    truncated_fields: z.array(z.string()).max(50),
    findings: count,
    site_findings: count,
  }),
});

const ruleCoverageSchema = z.object({
  status: z.enum(['evaluated', 'not_evaluated']), reason: z.string().optional(), evaluated: count, findings: count, skipped: counts.default({}),
});
const optionalCount = count.nullable().optional();

export const overviewSchema = z.object({
  status: z.literal('ok'),
  snapshot: snapshotSchema,
  run: z.object({
    id: uuidSchema, scope: z.enum(['homepage', 'site']), status: z.string(), stage: z.string().nullable(), partial: z.boolean(),
    pages_total: z.number().int().nullable(), error_code: z.string().nullable(), created_at: z.string(), started_at: z.string().nullable(),
    finished_at: z.string().nullable(), engine_version: z.string().nullable(), rule_manifest_source: z.string().nullable(),
    robots_status: z.string().nullable(), sitemap_urls_found: z.number().int().nullable(), sitemap_truncated: z.boolean(),
  }),
  counts: z.object({
    findings_total: count, website_findings: count, limitations: count, page_findings: count, site_findings: count,
    by_severity: counts, by_category: counts, by_attribution: counts,
  }),
  pages: z.object({
    total: count, fetched: count, failed: count, by_status_class: counts,
    by_indexability: counts, by_indexability_reason: counts, by_canonical_kind: counts, in_sitemap: count,
  }),
  // requested (M4.8): planned targets with at least one request attempt; absent from an older server.
  link_targets: z.object({ total: count, checked: count, unchecked: count, requested: count.optional(), by_outcome: counts }),
  summary: z.object({
    pages_fetched: count, pages_failed: count, pages_skipped: count, page_findings: count,
    pages_failed_by_attribution: counts.default({}),
    site_findings_stored: count, site_findings_omitted: count, site_findings_detected: count, limitations_total: count,
    site_rule_coverage: z.record(z.string(), ruleCoverageSchema).default({}),
    crawl_limitations: z.object({
      partial: z.boolean().optional(), skipped_by_reason: counts.default({}), link_checks_not_concluded: count.optional(),
    }).default({ skipped_by_reason: {} }),
    link_targets_eligible: optionalCount, link_targets_planned: optionalCount, broken_links: optionalCount,
    broken_link_source_pages: optionalCount, redirected_links: optionalCount, duplicate_groups: optionalCount,
  }).nullable(),
});

export const historyItemSchema = z.object({
  id: uuidSchema,
  scope: z.enum(['homepage', 'site']),
  status: z.enum(['queued', 'running', 'succeeded', 'failed']),
  stage: z.string(),
  error_code: z.string().nullable(),
  error_message: z.string().nullable(),
  partial: z.boolean(),
  pages_done: count,
  findings_count: count,
  created_at: z.string(),
  started_at: z.string().nullable(),
  finished_at: z.string().nullable(),
  // M4.8a (absent from an older server; null when the run did not record it).
  engine_version: z.string().nullable().optional(),
  rule_manifest_source: z.string().nullable().optional(),
  summary: z.object({
    pages_fetched: count, pages_failed: count, findings_total: count, page_findings: count, site_findings_stored: count, site_findings_omitted: count,
    limitations_total: count,
    pages_skipped: count.optional(),
    skipped_by_reason: counts.nullable().optional(),
  }).nullable(),
});
export const historyListSchema = listSchema(historyItemSchema);

export type Paged<T> = { items: T[]; total: number; hasMore: boolean; nextCursor: string | null; snapshot: Snapshot };
export type AuditFinding = z.infer<typeof findingItemSchema>;
export type AuditFindingDetail = z.infer<typeof findingDetailSchema>['finding'];
export type AffectedPage = z.infer<typeof affectedPageSchema>;
export type AuditFacets = z.infer<typeof facetsSchema>;
export type AuditPageItem = z.infer<typeof pageItemSchema>;
export type AuditPageDetail = z.infer<typeof pageDetailSchema>['page'];
export type AuditOverview = z.infer<typeof overviewSchema>;
export type AuditHistoryItem = z.infer<typeof historyItemSchema>;
