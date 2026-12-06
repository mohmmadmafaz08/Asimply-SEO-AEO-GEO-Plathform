// Engine inputs, validated with zod: what public.seo_engine_inputs and public.seo_audit_inputs return, plus the
// business context and saved keywords. Everything else the engine knows comes from these objects.
import { z } from 'zod';

const metric = z.number().nonnegative();
const nullableMetric = metric.nullable().optional().transform((value) => value ?? null);
const coverageSchema = z.object({ days_in_range: z.number().int(), days_fetched: z.number().int(), days_truncated: z.number().int() });
const totalsSchema = z.object({
  start: z.string(), end: z.string(), days_in_range: z.number().int(), days_fetched: z.number().int(),
  clicks: nullableMetric, impressions: nullableMetric,
});

export const searchInputsSchema = z.object({
  current: totalsSchema,
  previous: totalsSchema.nullable(),
  coverage: z.object({
    query: coverageSchema, query_previous: coverageSchema.nullable(), page: coverageSchema, page_previous: coverageSchema.nullable(),
    query_page: coverageSchema,
  }),
  queries: z.array(z.object({
    query: z.string().min(1), clicks: metric, impressions: metric, position: nullableMetric,
    prev_clicks: nullableMetric, prev_impressions: nullableMetric, prev_position: nullableMetric,
  })).max(2000),
  pages: z.array(z.object({
    page: z.string().min(1), page_key_hash: z.string().nullable(), clicks: metric, impressions: metric, position: nullableMetric,
    prev_clicks: nullableMetric, prev_impressions: nullableMetric, prev_position: nullableMetric,
  })).max(1000),
  query_pages: z.array(z.object({
    query: z.string().min(1), page: z.string().min(1), page_key_hash: z.string().nullable(), clicks: metric, impressions: metric,
    position: nullableMetric,
  })).max(5000),
});

const headingSchema = z.object({
  level: z.number().int().min(1).max(6), text: z.string().max(2000),
  landmark: z.string().nullish().transform((value) => value ?? 'none'),
});
type Heading = z.infer<typeof headingSchema>;

/** Headings from the run's heading table, or the page's stored headings jsonb; malformed entries are skipped. */
function parseHeadings(value: unknown): Heading[] {
  if (!Array.isArray(value)) return [];
  const headings: Heading[] = [];
  for (const item of value.slice(0, 500)) {
    const parsed = headingSchema.safeParse(item);
    if (parsed.success) headings.push(parsed.data);
  }
  return headings;
}

export const auditInputsSchema = z.object({
  run: z.object({ id: z.string().uuid(), scope: z.string(), finished_at: z.string().nullable() }).nullable(),
  pages: z.array(z.object({
    id: z.string().uuid(), url: z.string(), url_key_hash: z.string().nullable(), http_status: z.number().int().nullable(),
    fetch_status: z.string(), title: z.string().nullable(), meta_description: z.string().nullable(), indexability: z.string().nullable(),
    depth: z.number().int().nullable(),
    headings: z.unknown().transform(parseHeadings),
  })).max(500).optional().default([]),
  findings: z.array(z.object({
    id: z.string().uuid(), page_id: z.string().uuid(), rule_id: z.string(), category: z.string(), severity: z.string(), title: z.string(),
  })).max(20_000).optional().default([]),
});

export type SearchInputs = z.infer<typeof searchInputsSchema>;
export type AuditInputs = z.infer<typeof auditInputsSchema>;
export type AuditPage = AuditInputs['pages'][number];
export type AuditFinding = AuditInputs['findings'][number];

export type BusinessContext = {
  industry: string;
  productsServices: string[];
  targetLocations: string[];
  targetAudience: string;
};

export type Period = { start: string; end: string; compareStart: string; compareEnd: string };

export type EngineInputs = {
  projectDomain: string;
  projectName: string;
  business: BusinessContext | null;
  audit: AuditInputs;
  /** Null when Search Console is not connected or has no data for the period. */
  search: SearchInputs | null;
  period: Period | null;
  savedKeywords: string[];
};
