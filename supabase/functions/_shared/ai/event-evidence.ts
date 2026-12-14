// Evidence items for explaining one performance event (M7): the event itself (E1), its contributors, Google URL
// Inspection results, audit findings on affected pages and changes Asimply applied to the website. Built from the masked
// public.seo_event_ai_evidence document; malformed entries are dropped, never trusted. Figures (including the
// percentage change) are computed here, so the model only quotes them.
import { z } from 'zod';
import type { Evidence, EvidenceItem, EvidenceValue } from './evidence.ts';
import { cleanInput } from './sanitize.ts';

const num = z.number().nullable().optional().transform((value) => value ?? null);
const text = z.string().nullable().optional().transform((value) => value ?? null);
// A breakdown the investigation could not compute (no device or country data, a query event) is stored as null.
const lenient = <T extends z.ZodTypeAny>(item: T, max: number) => z.array(z.unknown()).nullable().optional().transform((values) =>
  (values ?? []).flatMap((value) => {
    const parsed = item.safeParse(value);
    return parsed.success ? [parsed.data as z.infer<T>] : [];
  }).slice(0, max));
const metrics = z.object({ clicks: num, impressions: num, ctr: num, position: num });
const contributor = z.object({ side: z.enum(['decline', 'improvement']), label: text, key: text, page_key: text, current: metrics, previous: metrics });

export const rawEventSchema = z.object({
  id: z.string().uuid(),
  scope: z.enum(['site', 'page', 'query']),
  metric: z.enum(['clicks', 'impressions', 'ctr', 'position']),
  direction: z.enum(['decline', 'improvement']),
  query: text,
  page: text,
  page_key: text,
  severity: z.enum(['high', 'medium', 'low']),
  severity_basis: z.string(),
  persistence: z.enum(['this_week', 'sustained_28_days']),
  status: z.string(),
  current_start: z.string(),
  current_end: z.string(),
  baseline_start: z.string(),
  baseline_end: z.string(),
  previous_value: z.number(),
  current_value: z.number(),
  absolute_change: z.number(),
  relative_change: num,
  days_consistent: z.number().int(),
  data_as_of: z.string(),
  first_detected_at: z.string(),
  evidence: z.object({
    rule: text,
    baseline: text,
    pages: lenient(contributor, 6),
    queries: lenient(contributor, 8),
    devices: lenient(contributor, 5),
    countries: lenient(contributor, 4),
    inspections: lenient(z.object({ page: text, page_key: text, verdict: text, coverage_state: text, indexing_state: text,
      inspected_at: text }), 5),
    findings: lenient(z.object({ id: z.string().uuid(), run_id: z.string().uuid(), rule_id: text, severity: text, title: text, page: text }), 10),
    website_changes: lenient(z.object({ task_id: z.string().uuid(), title: text, action_type: text, event: text, page: text, at: text }), 10),
  }).passthrough(),
});
export type RawEvent = z.infer<typeof rawEventSchema>;

const METRIC_LABEL = { clicks: 'Clicks', impressions: 'Impressions', ctr: 'CTR', position: 'Average position' } as const;
const DIMENSION = { pages: 'page', queries: 'query', devices: 'device', countries: 'country' } as const;

function subjectLabel(event: RawEvent): string {
  if (event.scope === 'site') return 'the whole site';
  return event.scope === 'page' ? `page ${cleanInput(event.page, 200)}` : `query "${cleanInput(event.query, 150)}"`;
}

function percent(value: number | null): number | null {
  return value === null ? null : Number((value * 100).toFixed(1));
}

/** Adds the event's items to the project evidence (refs E1, EC*, EI*, EF*, EW*). Returns the subject ref. */
export function addEventEvidence(evidence: Evidence, event: RawEvent): string {
  const t = cleanInput;
  const items: EvidenceItem[] = [];
  const link = { kind: 'seo_event' as const, id: event.id };
  items.push({ ref: 'E1', type: 'performance_event', asOf: event.data_as_of, link,
    label: `${METRIC_LABEL[event.metric]} ${event.direction === 'decline' ? 'declined' : 'improved'} for ${subjectLabel(event)}`,
    data: { metric: event.metric, direction: event.direction, scope: event.scope, page: t(event.page, 300) || null, query: t(event.query, 150) || null,
      period: `${event.current_start} to ${event.current_end}`, baseline_period: `${event.baseline_start} to ${event.baseline_end}`,
      previous_value: event.previous_value, current_value: event.current_value, absolute_change: event.absolute_change,
      percent_change: percent(event.relative_change), days_consistent_of_7: event.days_consistent, persistence: event.persistence,
      severity: event.severity, severity_basis: t(event.severity_basis, 400), detection_rule: t(event.evidence.rule, 400),
      baseline_explanation: t(event.evidence.baseline, 400), detected_at: event.first_detected_at } });
  let n = 0;
  for (const group of ['pages', 'queries', 'devices', 'countries'] as const) {
    for (const row of event.evidence[group]) {
      n += 1;
      const values: Record<string, EvidenceValue> = { dimension: DIMENSION[group], item: t(row.label, 300), side: row.side };
      for (const metric of ['clicks', 'impressions', 'ctr', 'position'] as const) {
        values[`${metric}_previous`] = row.previous[metric];
        values[`${metric}_current`] = row.current[metric];
      }
      items.push({ ref: `EC${n}`, type: 'event_contributor', asOf: event.data_as_of,
        label: `${DIMENSION[group]} ${t(row.label, 160)} (${row.side === 'decline' ? 'declined' : 'improved'})`,
        link: group === 'pages' && row.page_key ? { kind: 'seo_page', key: row.page_key } : group === 'queries' && row.key ? { kind: 'seo_query', key: row.key } : link,
        data: values });
    }
  }
  event.evidence.inspections.forEach((row, index) => items.push({ ref: `EI${index + 1}`, type: 'inspection', asOf: row.inspected_at,
    label: `Google URL Inspection of ${t(row.page, 200)}`, link: row.page_key ? { kind: 'seo_page', key: row.page_key } : link,
    data: { url: t(row.page, 300), verdict: row.verdict, coverage_state: t(row.coverage_state, 120), indexing_state: row.indexing_state } }));
  event.evidence.findings.forEach((row, index) => items.push({ ref: `EF${index + 1}`, type: 'finding', asOf: null,
    label: `${t(row.title, 160)} (${row.severity}) on ${t(row.page, 200)}`, link: { kind: 'audit_finding', runId: row.run_id, id: row.id },
    data: { rule: row.rule_id, severity: row.severity, title: t(row.title, 200), page: t(row.page, 300) } }));
  event.evidence.website_changes.forEach((row, index) => items.push({ ref: `EW${index + 1}`, type: 'website_change', asOf: row.at,
    label: `Asimply ${row.event === 'rolled_back' ? 'rolled back' : 'applied'} "${t(row.title, 160)}"`, link,
    data: { title: t(row.title, 200), change: row.action_type, event: row.event, page: t(row.page, 300), at: row.at } }));

  for (const item of items) {
    evidence.items.push(item);
    evidence.byRef.set(item.ref, item);
    for (const value of Object.values(item.data)) {
      for (const entry of Array.isArray(value) ? value : [value]) {
        if (typeof entry === 'number') evidence.numbers.add(String(Number(entry.toFixed(2))));
        else if (typeof entry === 'string') for (const match of entry.match(/\d+(?:\.\d+)?/g) ?? []) evidence.numbers.add(String(Number(match)));
      }
    }
  }
  // Absolute values of changes are quoted without their sign.
  for (const value of [event.absolute_change, percent(event.relative_change)]) {
    if (value !== null) evidence.numbers.add(String(Number(Math.abs(value).toFixed(2))));
  }
  evidence.hasSearchData = true;
  evidence.asOf = [evidence.asOf, event.data_as_of].filter((value): value is string => Boolean(value)).sort().at(-1) ?? null;
  return 'E1';
}
