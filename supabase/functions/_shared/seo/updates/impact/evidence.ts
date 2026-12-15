// The shape of public.seo_update_impact_evidence (display values assembled in SQL), validated leniently: a malformed
// entry is dropped, never trusted. Contributors are marked material with the same rules as the site (subject minimums).
import { z } from 'zod';
import { type Direction, directionOf, eligible, large } from '../../monitoring/rules.ts';
import { METRICS, metricValue, type Metric, type Totals } from '../../monitoring/series.ts';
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
  pages: lenient(contributor, 60),
  queries: lenient(contributor, 60),
  devices: lenient(contributor, 10),
  countries: lenient(contributor, 12),
  sections: lenient(contributor, 12),
  coverage: z.object({ query: coverage, page: coverage, query_page: coverage }).partial().nullable().optional(),
  query_clicks: z.object({ previous: z.number(), current: z.number() }).nullable().optional().transform((value) => value ?? null),
  keywords: lenient(z.object({ keyword: z.string(), key: text, topic_group: text, current: metrics, previous: metrics }), 50),
  landing_changes: lenient(z.object({ query: text, key: text, before: landingPage, after: landingPage }), 15),
  breadth: z.object({ queries: z.number(), down: z.number(), up: z.number() }).nullable().optional().transform((value) => value ?? null),
  inspections: lenient(z.object({ page_key: text, page: text, verdict: text, coverage_state: text, indexing_state: text,
    robots_txt_state: text, page_fetch_state: text, canonical_match: z.boolean().nullable().optional(), inspected_at: text }), 10),
  audit: z.object({ latest: run, before: run, new_total: num, not_comparable: num }).nullable().optional()
    .transform((value) => value ?? { latest: null, before: null, new_total: null, not_comparable: null }),
  new_findings: lenient(z.object({ id: z.string().uuid(), fingerprint: z.string().regex(/^[0-9a-f]{64}$/), run_id: z.string().uuid(), rule_id: text, severity: text, category: text, title: text,
    page: text, page_key: text }), 25).nullable(),
  website_changes: lenient(z.object({ task_id: z.string().uuid(), title: text, action_type: text, event: text, page: text, page_key: text,
    at: text }), 20),
});
export type ImpactEvidence = z.infer<typeof impactEvidenceSchema>;
export type Contributor = ImpactEvidence['pages'][number];

/** new_findings is null when there is no audit of the same scope both before and after the rollout start (nothing to compare). */
export function parseImpactEvidence(raw: unknown): ImpactEvidence {
  const parsed = impactEvidenceSchema.parse(raw ?? {});
  const hasBoth = parsed.audit.latest && parsed.audit.before && parsed.audit.latest.run_id !== parsed.audit.before.run_id;
  return { ...parsed, new_findings: hasBoth ? parsed.new_findings ?? [] : null };
}

/** One metric of one row, with whether it changed materially (the same rules and thresholds as the site, subject minimums). */
export type RowChange = { metric: Metric; absolute: number | null; relative: number | null; direction: Direction | null; material: boolean };
/** material, clicks_change and clicks_relative describe clicks; changes holds all four metrics. */
export type MarkedContributor = Contributor & { material: boolean; clicks_change: number | null; clicks_relative: number | null; changes: RowChange[] };

const asTotals = (row: Contributor['current']): Totals => ({ clicks: row.clicks ?? 0, impressions: row.impressions ?? 0, position: row.position });

/** Marks what changed materially per row (volume minimums scaled to the window, change threshold and absolute floor). */
export function markContributors(rows: Contributor[], thresholds: MonitoringThresholds, days: number): MarkedContributor[] {
  const min = minimums(thresholds, days, 'subject');
  return rows.map((row) => {
    const base = asTotals(row.previous);
    const cur = asTotals(row.current);
    const changes = METRICS.map((metric): RowChange => {
      const { absolute, relative: raw } = change(metricValue(metric, base), metricValue(metric, cur));
      const relative = metric === 'position' ? null : raw;
      if (absolute === null || absolute === 0) return { metric, absolute, relative, direction: null, material: false };
      const direction = directionOf(metric, absolute);
      return { metric, absolute, relative, direction, material: eligible(metric, direction, base, cur, min) && large(metric, absolute, relative, thresholds) };
    });
    const clicks = changes.find((item) => item.metric === 'clicks')!;
    return { ...row, material: clicks.material, clicks_change: clicks.absolute, clicks_relative: clicks.relative, changes };
  });
}

export const lostClicks = (pages: MarkedContributor[]) => pages.filter((page) => page.side === 'decline' && page.material);

/** New audit findings on pages whose clicks fell materially (one lost click is not a lead). */
export function findingsOnDecliningPages(evidence: ImpactEvidence, pages: MarkedContributor[]) {
  const keys = new Set(lostClicks(pages).flatMap((page) => (page.page_key ? [page.page_key] : [])));
  return (evidence.new_findings ?? []).filter((finding) => finding.page_key !== null && keys.has(finding.page_key));
}

/** Queries whose main page changed, only where the query had enough baseline clicks for that to mean something. */
export function establishedLandingChanges(evidence: ImpactEvidence, thresholds: MonitoringThresholds, days: number) {
  const min = minimums(thresholds, days, 'subject').clicks;
  return evidence.landing_changes.filter((row) => (row.before.clicks ?? 0) >= min && (row.after.clicks ?? 0) > 0);
}

export type MarkedKeyword = MarkedContributor & { keyword: string; topic_group: string | null };

/** Saved keywords marked like any query. */
export function markKeywords(rows: ImpactEvidence['keywords'], thresholds: MonitoringThresholds, days: number): MarkedKeyword[] {
  return rows.map((row) => {
    const side = (row.current.clicks ?? 0) < (row.previous.clicks ?? 0) ? 'decline' as const : 'improvement' as const;
    const [marked] = markContributors([{ side, label: row.keyword, key: row.key, page_key: null, current: row.current, previous: row.previous }], thresholds, days);
    return { ...marked, keyword: row.keyword, topic_group: row.topic_group };
  });
}

function sumMetrics(rows: Contributor['current'][]): Contributor['current'] {
  const clicks = rows.reduce((sum, row) => sum + (row.clicks ?? 0), 0);
  const impressions = rows.reduce((sum, row) => sum + (row.impressions ?? 0), 0);
  const ranked = rows.filter((row) => row.position !== null && (row.impressions ?? 0) > 0);
  const weight = ranked.reduce((sum, row) => sum + (row.impressions ?? 0), 0);
  return { clicks, impressions, ctr: impressions > 0 ? clicks / impressions : null,
    position: weight > 0 ? Math.round((ranked.reduce((sum, row) => sum + row.position! * row.impressions!, 0) / weight) * 100) / 100 : null };
}

/** The team's own topic groups: their saved keywords added up (only keywords with a group). */
export function topicRows(rows: ImpactEvidence['keywords'], thresholds: MonitoringThresholds, days: number): MarkedContributor[] {
  const groups = new Map<string, ImpactEvidence['keywords']>();
  for (const row of rows) if (row.topic_group) groups.set(row.topic_group, [...(groups.get(row.topic_group) ?? []), row]);
  const summed = [...groups].map(([label, members]): Contributor => {
    const current = sumMetrics(members.map((row) => row.current));
    const previous = sumMetrics(members.map((row) => row.previous));
    return { side: current.clicks! < previous.clicks! ? 'decline' : 'improvement', label, key: null, page_key: null, current, previous };
  });
  return markContributors(summed, thresholds, days).sort((a, b) => Math.abs(b.clicks_change ?? 0) - Math.abs(a.clicks_change ?? 0));
}
