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

export type LinkTarget = z.infer<typeof linkTargetSchema>;
export type LinkingPage = z.infer<typeof linkingPageSchema>;
export type Comparison = z.infer<typeof comparisonSchema>;
export type ComparisonItem = z.infer<typeof comparisonItemSchema>;
