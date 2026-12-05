import { z } from 'zod';
import { attributionSchema, categorySchema, count, counts, listSchema, severitySchema, snapshotSchema } from './auditSchemas';
import { uuidSchema } from './workspaceDataSchema';

// Link targets, the pages linking to a target or a page, and run comparisons (public.audit_* RPCs).
// Every URL is the stored masked display value.

export const linkTargetSchema = z.object({
  id: z.number().int(), url: z.string(), state: z.string(), outcome: z.string().nullable(), error_code: z.string().nullable(),
  http_status: z.number().int().nullable(), final_url: z.string().nullable(), broken_via_redirect: z.boolean().nullable(),
  requests: count, observations: count, referring_pages: count,
});
export const linkTargetListSchema = listSchema(linkTargetSchema);
/** One target (audit_link_target): the same projection as a list item. */
export const linkTargetDetailSchema = z.object({ status: z.literal('ok'), snapshot: snapshotSchema.default('final'), target: linkTargetSchema });

/** A fetched page of the run that links to a target (audit_link_referrers) or to a page (audit_page_inlinks). */
export const linkingPageSchema = z.object({
  id: uuidSchema, url: z.string(), http_status: z.number().int().nullable(), title: z.string().nullable(), occurrences: count,
});
export const linkingPageListSchema = listSchema(linkingPageSchema);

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
  // M4.8a (absent from an older server): the finding's page in each run and the evidence level per run.
  base_page_id: uuidSchema.nullable().optional(),
  page_id: uuidSchema.nullable().optional(),
  // A finding of one run only: the page with the same address in the other run (null when that run has none).
  other_page_id: uuidSchema.nullable().optional(),
  base_evidence_level: z.string().nullable().optional(),
  evidence_level: z.string().nullable().optional(),
});
const comparedRunSchema = z.object({
  id: uuidSchema, created_at: z.string(), partial: z.boolean(), manifest: z.string().nullable(),
  extractor_version: z.string().nullable().optional(), scope: z.enum(['homepage', 'site']).optional(),
  engine_version: z.string().nullable().optional(),
});
export const comparisonSchema = listSchema(comparisonItemSchema).omit({ snapshot: true }).extend({
  sort: z.enum(['class', 'severity', 'title']).optional(),
  runs: z.object({ base: comparedRunSchema, compared: comparedRunSchema }),
  coverage: z.object({
    base_pages: count, compared_pages: count, base_pages_reassessed: count, extractor_compatible: z.boolean(),
    limitations: z.array(z.string()),
  }),
  counts: z.object({
    total: count, by_class: counts, reasons: counts, attribution_changed: count,
    // M4.8a: per class under every filter except class; per source under every filter except source.
    matched_by_class: counts.optional(),
    matched_by_source: z.object({ website: count, limitations: count }).optional(),
  }),
});
/** A comparison the server refused (same run, unfinished run, different scope, base not older). */
export const incompatibleSchema = z.object({ status: z.literal('incompatible'), reason: z.string() });

export type LinkTarget = z.infer<typeof linkTargetSchema>;
export type LinkingPage = z.infer<typeof linkingPageSchema>;
export type Comparison = z.infer<typeof comparisonSchema>;
export type ComparisonItem = z.infer<typeof comparisonItemSchema>;
