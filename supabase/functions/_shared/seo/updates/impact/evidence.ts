// The shape of public.seo_update_impact_evidence (display values assembled in SQL), validated leniently: a malformed
// entry is dropped, never trusted. Contributors are marked material with the same rules as the site (subject minimums).
import { z } from 'zod';
import { directionOf, eligible, large } from '../../monitoring/rules.ts';
import type { MonitoringThresholds } from '../../monitoring/thresholds.ts';
import { change, minimums } from './assess.ts';

const num = z.number().nullable().optional().transform((value) => value ?? null);
const text = z.string().nullable().optional().transform((value) => value ?? null);
const lenient = <T extends z.ZodTypeAny>(item: T, max: number) => z.array(z.unknown()).nullable().optional().transform((values) =>
  (values ?? []).flatMap((value) => {
    const parsed = item.safeParse(value);
    return parsed.success ? [parsed.data as z.infer<T>] : [];
  }).slice(0, max));
const metrics = z.object({ clicks: num, impressions: num, ctr: num, position: num });
const contributor = z.object({ side: z.enum(['decline', 'improvement']), label: text, key: text, page_key: text, current: metrics, previous: metrics });
const coverage = z.object({ days_in_range: z.number(), days_fetched: z.number(), days_truncated: z.number() }).nullable().optional();
const run = z.object({ run_id: z.string().uuid(), finished_at: text, scope: text }).nullable().optional().transform((value) => value ?? null);
const landingPage = z.object({ page: text, page_key: text, clicks: num });

export const impactEvidenceSchema = z.object({
  pages: lenient(contributor, 30),
  queries: lenient(contributor, 30),
  devices: lenient(contributor, 10),
  countries: lenient(contributor, 12),
  coverage: z.object({ query: coverage, page: coverage, query_page: coverage }).partial().nullable().optional(),
  keywords: lenient(z.object({ keyword: z.string(), key: text, topic_group: text, current: metrics, previous: metrics }), 50),
  landing_changes: lenient(z.object({ query: text, key: text, before: landingPage, after: landingPage }), 15),
  breadth: z.object({ queries: z.number(), down: z.number(), up: z.number() }).nullable().optional().transform((value) => value ?? null),
  inspections: lenient(z.object({ page_key: text, page: text, verdict: text, coverage_state: text, indexing_state: text,
    robots_txt_state: text, page_fetch_state: text, canonical_match: z.boolean().nullable().optional(), inspected_at: text }), 10),
  audit: z.object({ latest: run, before: run }).nullable().optional().transform((value) => value ?? { latest: null, before: null }),
  new_findings: lenient(z.object({ id: z.string().uuid(), run_id: z.string().uuid(), rule_id: text, severity: text, category: text, title: text,
    page: text, page_key: text, on_declining_page: z.boolean().nullable().optional() }), 15).nullable(),
  website_changes: lenient(z.object({ task_id: z.string().uuid(), title: text, action_type: text, event: text, page: text, page_key: text,
    at: text }), 20),
});
export type ImpactEvidence = z.infer<typeof impactEvidenceSchema>;
export type Contributor = ImpactEvidence['pages'][number];

/** new_findings is null when there is no audit both before and after the rollout start (nothing to compare). */
export function parseImpactEvidence(raw: unknown): ImpactEvidence {
  const parsed = impactEvidenceSchema.parse(raw ?? {});
  const hasBoth = parsed.audit.latest && parsed.audit.before && parsed.audit.latest.run_id !== parsed.audit.before.run_id;
  return { ...parsed, new_findings: hasBoth ? parsed.new_findings ?? [] : null };
}

export type MarkedContributor = Contributor & { material: boolean; clicks_change: number | null; clicks_relative: number | null };

/** Marks contributors whose clicks changed materially (subject minimums scaled to the window, threshold and floor). */
export function markContributors(rows: Contributor[], thresholds: MonitoringThresholds, days: number): MarkedContributor[] {
  const min = minimums(thresholds, days, 'subject');
  return rows.map((row) => {
    const previous = row.previous.clicks ?? 0;
    const current = row.current.clicks ?? 0;
    const { absolute, relative } = change(previous, current);
    const base = { clicks: previous, impressions: row.previous.impressions ?? 0, position: row.previous.position };
    const cur = { clicks: current, impressions: row.current.impressions ?? 0, position: row.current.position };
    const material = absolute !== null && absolute !== 0 && eligible('clicks', directionOf('clicks', absolute), base, cur, min)
      && large('clicks', absolute, relative, thresholds);
    return { ...row, material, clicks_change: absolute, clicks_relative: relative };
  });
}
