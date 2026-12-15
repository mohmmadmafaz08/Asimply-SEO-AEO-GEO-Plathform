// Assesses every official update of the last 16 months for one project and stores the results atomically
// (public.seo_store_update_assessments). The generation is taken before any input is loaded, so an older run that
// finishes last is refused as stale. Idempotent: the same data gives the same assessments.
import { z } from 'zod';
import { siteSeries, type Series, totals, metricValue, METRICS, daysOf } from '../../monitoring/series.ts';
import { resolveMonitoringThresholds, type MonitoringThresholds } from '../../monitoring/thresholds.ts';
import { addDays } from '../../sync/plan.ts';
import { assessSite, change, unavailableDays, type Outcome } from './assess.ts';
import { establishedLandingChanges, markContributors, markKeywords, parseImpactEvidence, topicRows } from './evidence.ts';
import { investigate, type Seasonality } from './investigate.ts';
import { recoveryPlan } from './recovery.ts';
import { IMPACT_ENGINE_VERSION, MAX_UPDATE_AGE_DAYS, daysBetween, overlapping, planWindows, type Plan, type UpdateRef, type Window } from './windows.ts';

export type EvidenceQuery = { baseline: Window; post: Window; rolloutStart: string };
export interface ImpactStore {
  begin(projectId: string): Promise<number>;
  dataRange(projectId: string): Promise<unknown>;
  updates(): Promise<unknown>;
  siteDays(projectId: string, start: string, end: string): Promise<unknown>;
  evidence(projectId: string, query: EvidenceQuery): Promise<unknown>;
  settings(projectId: string): Promise<unknown>;
  save(projectId: string, payload: { generation: number; assessments: Record<string, unknown>[] }): Promise<unknown>;
}
export type ImpactSummary = { assessed: number; stored: number; stale: number; dataThrough: string | null };

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const rangeSchema = z.object({ first_day: date.nullable(), last_day: date.nullable() });
const updatesSchema = z.array(z.object({ id: z.string().uuid(), kind: z.string(), title: z.string(), status: z.enum(['ongoing', 'completed']),
  start_date: date, end_date: date.nullable(), revision: z.number().int(), docs_url: z.string().nullable().optional() }));
const daySchema = z.array(z.object({ date, fetched: z.boolean(), clicks: z.number().nullable(), impressions: z.number().nullable(),
  position: z.number().nullable() }));
const storedSchema = z.object({ stored: z.number().int(), stale: z.number().int() });

function summary(series: Series, window: Window | null) {
  const value = window ? totals(series, window) : null;
  return value ? Object.fromEntries(METRICS.map((metric) => [metric, metricValue(metric, value)])) : null;
}

function headline(series: Series, baseline: Window | null, post: Window | null) {
  const before = summary(series, baseline);
  const after = summary(series, post);
  if (!before || !after) return null;
  return Object.fromEntries(METRICS.map((metric) => [metric, { previous: before[metric], current: after[metric],
    ...change(before[metric], after[metric]) }]));
}

function daily(series: Series, from: string, to: string, update: UpdateRef, w: { baseline: Window | null; post: Window | null }) {
  return daysOf({ start: from, end: to }).map((day) => {
    const value = series.get(day);
    const phase = w.baseline && day >= w.baseline.start && day <= w.baseline.end ? 'baseline'
      : w.post && day >= w.post.start && day <= w.post.end ? 'post'
      : day >= update.start_date && day <= (update.end_date ?? to) ? 'rollout' : 'between';
    return { date: day, phase, clicks: value?.clicks ?? null, impressions: value?.impressions ?? null,
      ctr: value ? metricValue('ctr', value) : null, position: value ? metricValue('position', value) : null };
  });
}

function rolloutAverages(series: Series, update: UpdateRef, end: string, baseline: Window | null) {
  const window = { start: update.start_date, end: update.end_date && update.end_date < end ? update.end_date : end };
  const days = daysOf(window).filter((day) => series.get(day));
  if (days.length === 0) return null;
  const avg = (list: string[], key: 'clicks' | 'impressions') => Math.round((list.reduce((sum, day) => sum + (series.get(day)?.[key] ?? 0), 0) / list.length) * 10) / 10;
  const base = baseline ? daysOf(baseline).filter((day) => series.get(day)) : [];
  return { start: window.start, end: window.end, days_with_data: days.length, clicks_per_day: avg(days, 'clicks'),
    impressions_per_day: avg(days, 'impressions'), baseline_clicks_per_day: base.length ? avg(base, 'clicks') : null,
    baseline_impressions_per_day: base.length ? avg(base, 'impressions') : null };
}

function seasonality(series: Series, baseline: Window, post: Window): Seasonality {
  const shift = (window: Window) => ({ start: addDays(window.start, -364), end: addDays(window.end, -364) });
  const b = shift(baseline);
  const p = shift(post);
  const before = totals(series, b);
  const after = totals(series, p);
  if (!before || !after) return { available: false, clicks_relative: null, impressions_relative: null, baseline: b, post: p };
  return { available: true, clicks_relative: change(before.clicks, after.clicks).relative,
    impressions_relative: change(before.impressions, after.impressions).relative, baseline: b, post: p };
}

/** The latest whole windows of final data against the baseline (equal length), once they no longer touch the rollout. */
function progress(series: Series, plan: Extract<Plan, { kind: 'assess' }>, update: UpdateRef, dataThrough: string) {
  const latest = { start: addDays(dataThrough, -(plan.days - 1)), end: dataThrough };
  if (latest.start <= plan.post.start || (update.end_date && latest.start <= update.end_date)) return null;
  return { window: latest, days: plan.days, comparison: headline(series, plan.baseline, latest),
    note: 'The latest final days compared with the pre-update baseline over equal windows. This shows how search performance compares now; it does not show that the site recovered or why it changed.' };
}

async function assessOne(store: ImpactStore, projectId: string, update: UpdateRef & { docs_url?: string | null }, all: UpdateRef[],
  series: Series, dataThrough: string | null, thresholds: MonitoringThresholds) {
  const plan = planWindows(update, dataThrough);
  const base = { update_id: update.id, engine_version: IMPACT_ENGINE_VERSION, update_revision: update.revision, data_through: dataThrough,
    rollout_start: update.start_date, rollout_end: update.end_date };
  if (plan.kind === 'not_applicable' || plan.kind === 'no_data') {
    return { ...base, outcome: plan.kind === 'not_applicable' ? 'not_applicable' : 'insufficient_data', stage: 'none', detail: plan.detail,
      result: { method: plan.detail, limitations: [] } };
  }
  const span = { baseline: plan.baseline, post: plan.post };
  const overlaps = overlapping(update, all, span, dataThrough!);
  if (plan.kind === 'pending') {
    const items = recoveryPlan({ update, outcome: 'pending', evidence: parseImpactEvidence({}), pages: [], investigation: [],
      availableFrom: plan.availableFrom, docsUrl: update.docs_url ?? null });
    const missing = plan.baseline && plan.post ? unavailableDays(series, [plan.baseline, plan.post]) : 0;
    return { ...base, outcome: 'pending', stage: plan.days ? 'preliminary' : 'none', detail: plan.detail,
      baseline_start: plan.baseline?.start ?? null, baseline_end: plan.baseline?.end ?? null, post_start: plan.post?.start ?? null,
      post_end: plan.post?.end ?? null, window_days: plan.days,
      result: { headline: missing === 0 ? headline(series, plan.baseline, plan.post) : null, preliminary: true, unavailable_days: missing,
        daily: plan.baseline ? daily(series, plan.baseline.start, dataThrough!, update, span) : [],
        rollout: rolloutAverages(series, update, dataThrough!, plan.baseline), overlapping: overlaps, recovery: { items },
        method: `Preliminary: the latest ${plan.days ?? 0} final days against the ${plan.days ?? 0} days before the rollout start. Not classified until the rollout is complete and 14 days of final data follow.`,
        limitations: ['A preliminary comparison includes rollout days and is not a classification.'] } };
  }
  const loaded = parseImpactEvidence(await store.evidence(projectId, { baseline: plan.baseline, post: plan.post, rolloutStart: update.start_date }));
  const evidence = { ...loaded, landing_changes: establishedLandingChanges(loaded, thresholds, plan.days) };
  const pages = markContributors(evidence.pages, thresholds, plan.days);
  const queries = markContributors(evidence.queries, thresholds, plan.days);
  const devices = markContributors(evidence.devices, thresholds, plan.days);
  const countries = markContributors(evidence.countries, thresholds, plan.days);
  const keywords = markKeywords(evidence.keywords, thresholds, plan.days);
  const site = assessSite(series, plan, thresholds, { decline: pages.some((p) => p.material && p.side === 'decline'),
    improvement: pages.some((p) => p.material && p.side === 'improvement') });
  const outcome: Outcome = site.outcome;
  const season = seasonality(series, plan.baseline, plan.post);
  const investigation = investigate({ update, outcome, evidence, pages, segments: [...devices, ...countries], keywords, seasonality: season, overlaps,
    changeRatio: thresholds.change_ratio, siteClicks: site.metrics.find((item) => item.metric === 'clicks')?.relative ?? null });
  const seen = new Set<string>();
  const items = recoveryPlan({ update, outcome, evidence, pages, investigation, availableFrom: null, docsUrl: update.docs_url ?? null })
    .filter((item) => (seen.has(item.key) ? false : (seen.add(item.key), true)));
  const truncated = ['query', 'page'].some((set) => (evidence.coverage?.[set as 'query' | 'page']?.days_truncated ?? 0) > 0);
  return { ...base, outcome, stage: plan.stage, detail: site.detail, baseline_start: plan.baseline.start, baseline_end: plan.baseline.end,
    post_start: plan.post.start, post_end: plan.post.end, window_days: plan.days,
    result: {
      headline: headline(series, plan.baseline, plan.post), metrics: site.metrics, unavailable_days: site.unavailable,
      daily: daily(series, plan.baseline.start, plan.post.end, update, span), rollout: rolloutAverages(series, update, dataThrough!, plan.baseline),
      contributors: { pages, queries, devices, countries, sections: markContributors(evidence.sections, thresholds, plan.days),
        topics: topicRows(evidence.keywords, thresholds, plan.days) }, keywords, query_clicks: evidence.query_clicks,
      coverage: evidence.coverage ?? null, overlapping: overlaps, seasonality: season, progress: progress(series, plan, update, dataThrough!),
      investigation: { items: investigation }, recovery: { items }, thresholds,
      method: `${plan.days} final days after the rollout (${plan.post.start} to ${plan.post.end}) against the ${plan.days} days before it began (${plan.baseline.start} to ${plan.baseline.end}): equal windows with the same weekdays. Rollout days are excluded. A metric changed materially when it moved by at least ${Math.round(thresholds.change_ratio * 100)}% (position: ${thresholds.position_change} positions), above the volume minimums, on at least ${Math.ceil((plan.days * 5) / 7)} of ${plan.days} days against the same weekday's baseline mean.`,
      limitations: [
        ...(plan.stage === 'early' ? [`Early assessment over ${plan.days} days; the final one uses 28 days.`] : []),
        ...(truncated ? ['Search Console capped the page or query rows on some days, so page and query lists may be incomplete; site totals are not affected.'] : []),
        ...(overlaps.length > 0 ? ['Other official updates overlap the compared period; their effects cannot be separated.'] : []),
        'Search Console clicks are clicks from Google Search, not website visits. Average position is an impression-weighted average, not a live ranking.',
        'The assessment shows what changed around the update, not why.',
      ] } };
}

export async function runImpact(store: ImpactStore, projectId: string, today: string): Promise<ImpactSummary> {
  const generation = z.number().int().positive().parse(await store.begin(projectId));
  const range = rangeSchema.parse(await store.dataRange(projectId) ?? { first_day: null, last_day: null });
  const thresholds = resolveMonitoringThresholds(await store.settings(projectId));
  const all = updatesSchema.parse(await store.updates() ?? []) as (UpdateRef & { docs_url?: string | null })[];
  const recent = all.filter((update) => daysBetween(update.start_date, today) <= MAX_UPDATE_AGE_DAYS);
  const dataThrough = range.last_day;
  let series: Series = new Map();
  if (range.first_day && dataThrough) {
    const from = [range.first_day, addDays(dataThrough, -800)].sort().at(-1)!;
    series = siteSeries(daySchema.parse(await store.siteDays(projectId, from, dataThrough)));
  }
  const assessments: Record<string, unknown>[] = [];
  for (const update of recent) assessments.push(await assessOne(store, projectId, update, all, series, dataThrough, thresholds));
  const stored = storedSchema.parse(await store.save(projectId, { generation, assessments }));
  return { assessed: assessments.length, ...stored, dataThrough };
}
