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

const count = z.number().int().nonnegative();
const counts = z.record(z.string(), count);
const fetchStatus = z.enum(['fetched', 'failed']);

/** 'live' while a run is active: rows can still change, so totals and page counts are not stable. */
export const snapshotSchema = z.enum(['final', 'live']);
export type Snapshot = z.infer<typeof snapshotSchema>;

function listSchema<T extends z.ZodType>(item: T) {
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
  status: z.literal('ok'), total: count, by_severity: counts, by_category: counts, by_attribution: counts, by_origin: counts, by_rule: counts,
});

export const pageItemSchema = z.object({
  id: uuidSchema,
  url: z.string(),
  final_url: z.string().nullable(),
  http_status: z.number().int().nullable(),
  fetch_status: fetchStatus,
  title: z.string().nullable(),
  indexability: z.enum(['indexable', 'non_indexable', 'unknown', 'not_collected']),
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
    depth: z.number().int().nullable(),
    inlinks_internal: z.number().int().nullable(),
    signal_status: z.record(z.string(), signalState).nullable(),
    in_sitemap: z.boolean(),
    fetched_at: z.string(),
    findings: count,
    site_findings: count,
  }),
});

export const overviewSchema = z.object({
  status: z.literal('ok'),
  snapshot: snapshotSchema,
  run: z.object({
    id: uuidSchema, scope: z.enum(['homepage', 'site']), status: z.string(), partial: z.boolean(),
    pages_total: z.number().int().nullable(), rule_manifest_source: z.string().nullable(), sitemap_truncated: z.boolean(),
  }),
  counts: z.object({
    findings_total: count, website_findings: count, limitations: count, page_findings: count, site_findings: count,
    by_severity: counts, by_category: counts, by_attribution: counts,
  }),
  pages: z.object({ total: count, fetched: count, failed: count, by_status_class: counts }),
  link_targets: z.object({ total: count, checked: count, unchecked: count, by_outcome: counts }),
  summary: z.object({
    pages_fetched: count, pages_failed: count, pages_skipped: count, page_findings: count,
    site_findings_stored: count, site_findings_omitted: count, site_findings_detected: count, limitations_total: count,
    crawl_limitations: z.record(z.string(), z.unknown()),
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
  summary: z.object({ page_findings: count, site_findings_stored: count, site_findings_omitted: count, limitations_total: count }).nullable(),
});
export const historyListSchema = listSchema(historyItemSchema);

export const linkTargetSchema = z.object({
  id: z.number().int(), url: z.string(), state: z.string(), outcome: z.string().nullable(), error_code: z.string().nullable(),
  http_status: z.number().int().nullable(), final_url: z.string().nullable(), broken_via_redirect: z.boolean().nullable(),
  requests: count, observations: count, referring_pages: count,
});
export const linkTargetListSchema = listSchema(linkTargetSchema);

export const comparisonItemSchema = z.object({
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  // superseded (M4.6.1): only in the base run, and the newer run shows a different failure of the same page.
  class: z.enum(['new', 'not_comparable_new', 'persistent', 'rule_changed', 'resolved', 'superseded', 'not_reassessed']),
  basis: z.string().nullable(),
  reason: z.string().nullable(),
  rule_id: z.string(),
  base_rule_version: z.number().int().nullable(),
  rule_version: z.number().int().nullable(),
  severity: severitySchema,
  category: categorySchema,
  title: z.string(),
  scope: z.enum(['page', 'site']),
  /** Masked display URL (every query value, fragments and token-like path segments replaced by ***). */
  page_url: z.string().nullable(),
  /** Who the finding was about in each run; they differ when, e.g., a website-confirmed failure is now seen by the provider only. */
  base_attribution: attributionSchema.nullable(),
  attribution: attributionSchema.nullable(),
  base_finding_id: uuidSchema.nullable(),
  finding_id: uuidSchema.nullable(),
});
export const comparisonSchema = listSchema(comparisonItemSchema).omit({ snapshot: true }).extend({
  runs: z.record(z.enum(['base', 'compared']), z.object({ id: uuidSchema, partial: z.boolean(), manifest: z.string().nullable() })),
  coverage: z.object({
    base_pages: count, compared_pages: count, base_pages_reassessed: count, extractor_compatible: z.boolean(),
    limitations: z.array(z.string()),
  }),
  counts: z.object({ total: count, by_class: counts, reasons: counts, attribution_changed: count }),
});
/** A comparison the server refused (same run, unfinished run, different scope, base not older). */
export const incompatibleSchema = z.object({ status: z.literal('incompatible'), reason: z.string() });

export type Paged<T> = { items: T[]; total: number; hasMore: boolean; nextCursor: string | null; snapshot: Snapshot };
export type AuditFinding = z.infer<typeof findingItemSchema>;
export type AuditFindingDetail = z.infer<typeof findingDetailSchema>['finding'];
export type AffectedPage = z.infer<typeof affectedPageSchema>;
export type AuditFacets = z.infer<typeof facetsSchema>;
export type AuditPageItem = z.infer<typeof pageItemSchema>;
export type AuditPageDetail = z.infer<typeof pageDetailSchema>['page'];
export type AuditOverview = z.infer<typeof overviewSchema>;
export type AuditHistoryItem = z.infer<typeof historyItemSchema>;
export type LinkTarget = z.infer<typeof linkTargetSchema>;
export type Comparison = z.infer<typeof comparisonSchema>;
export type ComparisonItem = z.infer<typeof comparisonItemSchema>;
