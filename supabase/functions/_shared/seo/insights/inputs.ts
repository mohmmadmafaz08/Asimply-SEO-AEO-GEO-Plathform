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
const queryPageSchema = z.object({
  query: z.string().min(1), page: z.string().min(1), page_key_hash: z.string().nullable(), clicks: metric, impressions: metric,
  position: nullableMetric,
});

export const searchInputsSchema = z.object({
  current: totalsSchema,
  previous: totalsSchema.nullable(),
  coverage: z.object({
    query: coverageSchema, query_previous: coverageSchema.nullable(), page: coverageSchema, page_previous: coverageSchema.nullable(),
    query_page: coverageSchema, query_page_previous: coverageSchema.nullable().optional().transform((value) => value ?? null),
  }),
  queries: z.array(z.object({
    query: z.string().min(1), clicks: metric, impressions: metric, position: nullableMetric,
    prev_clicks: nullableMetric, prev_impressions: nullableMetric, prev_position: nullableMetric,
  })).max(2000),
  /** Queries with rows in the previous period only. */
  queries_lost: z.array(z.object({
    query: z.string().min(1), prev_clicks: metric, prev_impressions: metric, prev_position: nullableMetric,
  })).max(500).optional().default([]),
  pages: z.array(z.object({
    page: z.string().min(1), page_key_hash: z.string().nullable(), clicks: metric, impressions: metric, position: nullableMetric,
    prev_clicks: nullableMetric, prev_impressions: nullableMetric, prev_position: nullableMetric,
  })).max(1000),
  query_pages: z.array(queryPageSchema).max(5000),
  query_pages_previous: z.array(queryPageSchema).max(5000).optional().default([]),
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
  /** Internal links between audited pages of the run (stored by the crawl). */
  links: z.array(z.object({
    from: z.string().uuid(), to: z.string().uuid(), anchor: z.string().nullable(), landmark: z.string(),
  })).max(20_000).optional().default([]),
  /** Stored Google URL Inspection results for the current property (Google-reported, not Asimply findings). */
  inspections: z.array(z.object({
    page_key: z.string().regex(/^[0-9a-f]{64}$/), verdict: z.string().nullable(), coverage_state: z.string().nullable(),
    indexing_state: z.string().nullable(), robots_txt_state: z.string().nullable(), page_fetch_state: z.string().nullable(),
    last_crawl_time: z.string().nullable(), canonical_match: z.boolean().nullable(), inspected_at: z.string(),
  })).max(5000).optional().default([]),
});

export type SearchInputs = z.infer<typeof searchInputsSchema>;
export type AuditInputs = z.infer<typeof auditInputsSchema>;
export type AuditPage = AuditInputs['pages'][number];
export type AuditFinding = AuditInputs['findings'][number];
export type Inspection = AuditInputs['inspections'][number];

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
  /** Project overrides of the evidence thresholds (validated; invalid overrides fall back to the defaults). */
  thresholdOverrides?: unknown;
};
