// The shape of public.ai_project_evidence (masked, bounded). Unknown or malformed entries are dropped, never trusted.
import { z } from 'zod';

const text = z.string().nullable().optional().transform((value) => value ?? null);
const num = z.number().nullable().optional().transform((value) => value ?? null);
const hex = z.string().regex(/^[0-9a-f]{64}$/);
const lenientArray = <T extends z.ZodTypeAny>(item: T, max: number) =>
  z.array(z.unknown()).max(max * 4).optional().default([]).transform((values) =>
    values.flatMap((value) => {
      const parsed = item.safeParse(value);
      return parsed.success ? [parsed.data as z.infer<T>] : [];
    }).slice(0, max));

const totals = z.object({ days: z.number().int(), clicks: num, impressions: num, position: num }).nullable().optional()
  .transform((value) => value ?? null);

export const rawEvidenceSchema = z.object({
  project: z.object({ name: z.string(), domain: z.string(), verified: z.boolean(), verified_at: text }),
  business: z.object({ industry: text, products: z.array(z.string()).nullable().optional(), locations: z.array(z.string()).nullable().optional(),
    audience: text, updated_at: text }).nullable().optional().transform((value) => value ?? null),
  audit: z.object({ run_id: z.string().uuid(), scope: z.string(), finished_at: text, pages_total: num, pages_failed: num,
    partial: z.boolean().nullable().optional() }).nullable().optional().transform((value) => value ?? null),
  pages: lenientArray(z.object({
    id: z.string().uuid(), key: hex.nullable(), url: z.string(), title: text, description: text, indexability: text, http_status: num,
    fetch_status: text, word_count: num, h1_count: num, inlinks: num, depth: num,
    headings: z.array(z.object({ level: z.number().int().min(1).max(6), text: z.string() })).max(12).optional().default([]),
  }), 25),
  findings: lenientArray(z.object({
    id: z.string().uuid(), rule_id: z.string(), severity: z.string(), category: z.string(), title: z.string(), page_id: z.string().uuid().nullable(),
    page: text, attribution: text,
  }), 40),
  search: z.object({
    status: z.string(), property: text, last_sync_at: text, last_day: text, current_start: text, previous_start: text, previous_end: text,
    current: totals, previous: totals,
  }).nullable().optional().transform((value) => value ?? null),
  queries: lenientArray(z.object({ key: hex, query: z.string(), clicks: num, impressions: num, position: num, previous_impressions: num }), 25),
  search_pages: lenientArray(z.object({ key: hex, url: z.string(), clicks: num, impressions: num, position: num }), 15),
  recommendations: lenientArray(z.object({
    id: z.string().uuid(), type: z.string(), priority: z.string(), title: z.string(), explanation: text, next_action: text, effort: text,
    page: text, page_key: hex.nullable().optional().transform((value) => value ?? null), query: text, topic: text, last_detected_at: text,
  }), 25),
  inspections: lenientArray(z.object({ key: hex, url: text, verdict: text, coverage_state: text, indexing_state: text,
    canonical_match: z.boolean().nullable().optional(), inspected_at: z.string() }), 10),
  candidates: lenientArray(z.object({ phrase: z.string(), relevance: z.string(), pages: num }), 25),
  insights: z.object({ generated_at: text, search_console_included: z.boolean().nullable().optional(), engine_version: text })
    .nullable().optional().transform((value) => value ?? null),
});

export type RawEvidence = z.infer<typeof rawEvidenceSchema>;
