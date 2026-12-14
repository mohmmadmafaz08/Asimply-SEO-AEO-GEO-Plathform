// Evidence items for the Recovery Advisor (M8): the official update (U1), the deterministic assessment (A1), the pages
// and queries that changed most (UC*), the investigation items (IV*) and the recovery recommendations (RI*). Built from
// the masked public.seo_update_ai_evidence document; malformed entries are dropped, never trusted. Every figure is
// computed by Asimply, so the model only quotes them. The assessment stays the source of truth.
import { z } from 'zod';
import type { Evidence, EvidenceItem, EvidenceValue } from './evidence.ts';
import { cleanInput } from './sanitize.ts';

const num = z.number().nullable().optional().transform((value) => value ?? null);
const text = z.string().nullable().optional().transform((value) => value ?? null);
const lenient = <T extends z.ZodTypeAny>(item: T, max: number) => z.array(z.unknown()).nullable().optional().transform((values) =>
  (values ?? []).flatMap((value) => {
    const parsed = item.safeParse(value);
    return parsed.success ? [parsed.data as z.infer<T>] : [];
  }).slice(0, max));
const metrics = z.object({ clicks: num, impressions: num, ctr: num, position: num });
const contributor = z.object({ side: z.enum(['decline', 'improvement']), label: text, key: text, page_key: text, current: metrics, previous: metrics,
  material: z.boolean().optional().default(false) });
const headlineMetric = z.object({ previous: num, current: num, absolute: num, relative: num }).nullable().optional();

export const rawUpdateSchema = z.object({
  update: z.object({ id: z.string().uuid(), kind: z.string(), title: z.string(), summary: text, status: z.string(), start_date: z.string(),
    end_date: text, source_url: z.string(), docs_url: text, revision: z.number().int() }),
  assessment: z.object({
    outcome: z.string(), stage: z.string(), detail: text, engine_version: z.string(), data_through: text, baseline_start: text, baseline_end: text,
    rollout_start: z.string(), rollout_end: text, post_start: text, post_end: text, window_days: num, update_revision: z.number().int(),
    assessed_at: z.string(),
    result: z.object({
      headline: z.object({ clicks: headlineMetric, impressions: headlineMetric, ctr: headlineMetric, position: headlineMetric }).nullable().optional(),
      method: text,
      limitations: z.array(z.string()).optional().default([]),
      contributors: z.object({ pages: lenient(contributor, 8), queries: lenient(contributor, 8) }).partial().nullable().optional(),
      investigation: z.object({ items: lenient(z.object({ key: z.string(), category: z.string(), level: z.string(), title: z.string(),
        detail: z.string(), source: z.string(), limitations: z.string() }), 20) }).nullable().optional(),
      recovery: z.object({ items: lenient(z.object({ key: z.string(), group: z.string(), title: z.string(), problem: z.string(), action: z.string(),
        priority: z.string(), verification: z.string(), page: text }), 20) }).nullable().optional(),
    }).passthrough(),
  }),
});
export type RawUpdate = z.infer<typeof rawUpdateSchema>;

const percent = (value: number | null) => (value === null ? null : Number((value * 100).toFixed(1)));

function addNumbers(evidence: Evidence, item: EvidenceItem) {
  for (const value of Object.values(item.data)) {
    for (const entry of Array.isArray(value) ? value : [value]) {
      if (typeof entry === 'number') {
        evidence.numbers.add(String(Number(entry.toFixed(2))));
        evidence.numbers.add(String(Number(Math.abs(entry).toFixed(2))));
      } else if (typeof entry === 'string') {
        for (const match of entry.match(/\d+(?:\.\d+)?/g) ?? []) evidence.numbers.add(String(Number(match)));
      }
    }
  }
}

/** Adds the update's items to the project evidence. Returns the subject ref (U1). */
export function addUpdateEvidence(evidence: Evidence, raw: RawUpdate): string {
  const t = cleanInput;
  const { update, assessment } = raw;
  const result = assessment.result;
  const link = { kind: 'seo_update' as const, id: update.id };
  const items: EvidenceItem[] = [];
  items.push({ ref: 'U1', type: 'search_update', asOf: update.end_date ?? update.start_date, link,
    label: `Official Google announcement: ${t(update.title, 160)}`,
    data: { title: t(update.title, 200), kind: update.kind, status: update.status, rollout_start: update.start_date, rollout_end: update.end_date,
      announcement: t(update.summary, 600), source: update.source_url, documentation: update.docs_url } });
  const headline: Record<string, EvidenceValue> = {};
  for (const metric of ['clicks', 'impressions', 'ctr', 'position'] as const) {
    const value = result.headline?.[metric];
    if (!value) continue;
    headline[`${metric}_before`] = value.previous;
    headline[`${metric}_after`] = value.current;
    headline[`${metric}_change`] = value.absolute;
    headline[`${metric}_percent_change`] = percent(value.relative);
  }
  items.push({ ref: 'A1', type: 'update_impact', asOf: assessment.data_through, link,
    label: `Asimply's impact assessment: ${assessment.outcome.replace(/_/g, ' ')} (${assessment.stage})`,
    data: { outcome: assessment.outcome, stage: assessment.stage, detail: t(assessment.detail, 600),
      baseline: assessment.baseline_start ? `${assessment.baseline_start} to ${assessment.baseline_end}` : null,
      after_update: assessment.post_start ? `${assessment.post_start} to ${assessment.post_end}` : null,
      window_days: assessment.window_days, method: t(result.method, 600), ...headline } });
  let n = 0;
  for (const group of ['pages', 'queries'] as const) {
    for (const row of result.contributors?.[group] ?? []) {
      n += 1;
      items.push({ ref: `UC${n}`, type: 'update_contributor', asOf: assessment.data_through,
        link: group === 'pages' && row.page_key ? { kind: 'seo_page', key: row.page_key } : group === 'queries' && row.key ? { kind: 'seo_query', key: row.key } : link,
        label: `${group === 'pages' ? 'Page' : 'Query'} ${t(row.label, 160)} (${row.side === 'decline' ? 'declined' : 'improved'})`,
        data: { item: t(row.label, 300), side: row.side, material_change: row.material, clicks_before: row.previous.clicks, clicks_after: row.current.clicks,
          impressions_before: row.previous.impressions, impressions_after: row.current.impressions,
          position_before: row.previous.position, position_after: row.current.position } });
    }
  }
  (result.investigation?.items ?? []).forEach((row, index) => items.push({ ref: `IV${index + 1}`, type: 'investigation', asOf: assessment.data_through,
    link, label: `${row.level} (${row.category.replace(/_/g, ' ')}): ${t(row.title, 160)}`,
    data: { level: row.level, category: row.category, title: t(row.title, 200), detail: t(row.detail, 500), source: t(row.source, 160),
      limitations: t(row.limitations, 300) } }));
  (result.recovery?.items ?? []).forEach((row, index) => items.push({ ref: `RI${index + 1}`, type: 'recovery_item', asOf: assessment.data_through,
    link, label: `Recovery recommendation: ${t(row.title, 160)}`,
    data: { key: row.key, group: row.group, title: t(row.title, 200), problem: t(row.problem, 400), action: t(row.action, 500),
      priority: row.priority, verification: t(row.verification, 300), page: t(row.page, 300) } }));
  for (const item of items) {
    evidence.items.push(item);
    evidence.byRef.set(item.ref, item);
    addNumbers(evidence, item);
  }
  for (const line of result.limitations) evidence.limitations.push(t(line, 300));
  evidence.hasSearchData = evidence.hasSearchData || result.headline != null;
  evidence.asOf = [evidence.asOf, assessment.data_through].filter((value): value is string => Boolean(value)).sort().at(-1) ?? null;
  return 'U1';
}
