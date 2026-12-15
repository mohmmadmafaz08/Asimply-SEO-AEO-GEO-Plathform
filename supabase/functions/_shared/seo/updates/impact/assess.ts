// Site-level impact classification (pure). Reuses the monitoring arithmetic and eligibility rules (M7): a
// metric changed materially only when both windows are complete, the volume is established (the weekly minimums scaled
// to the window length), the change reaches the relative threshold and the absolute floor, and it holds on at least 5
// of every 7 post-update days compared with the baseline mean of the same weekday. The outcome is a class, never a score.
import { directionOf, eligible, large, type Direction } from '../../monitoring/rules.ts';
import { daysOf, METRICS, metricValue, type Metric, round, type Series, type Totals, totals } from '../../monitoring/series.ts';
import type { MonitoringThresholds } from '../../monitoring/thresholds.ts';
import type { Window } from './windows.ts';

export type Outcome = 'decline' | 'improvement' | 'no_material_change' | 'mixed' | 'insufficient_data';

export type MetricChange = {
  metric: Metric; previous: number | null; current: number | null; absolute: number | null; relative: number | null;
  direction: Direction | null; material: boolean; eligible: boolean;
  /** null when not checked: the change did not reach the thresholds. */
  daysConsistent: number | null; daysRequired: number;
};

export type SiteAssessment = { outcome: Outcome; detail: string; metrics: MetricChange[]; baseline: Totals | null; post: Totals | null;
  unavailable: number };

const LABEL: Record<Metric, string> = { clicks: 'clicks', impressions: 'impressions', ctr: 'CTR', position: 'average position' };

export function minimums(thresholds: MonitoringThresholds, days: number, scope: 'site' | 'subject') {
  const scale = days / 7;
  return scope === 'site'
    ? { clicks: Math.ceil(thresholds.site_min_clicks * scale), impressions: Math.ceil(thresholds.site_min_impressions * scale) }
    : { clicks: Math.ceil(thresholds.subject_min_clicks * scale), impressions: Math.ceil(thresholds.subject_min_impressions * scale) };
}

export function unavailableDays(series: Series, windows: Window[]): number {
  return windows.reduce((count, window) => count + daysOf(window).filter((date) => !series.get(date)).length, 0);
}

/** The relative change of two values (null when the earlier one is 0 or either is missing). */
export function change(previous: number | null, current: number | null) {
  if (previous === null || current === null) return { absolute: null, relative: null };
  const absolute = round(current - previous, 6);
  return { absolute, relative: previous === 0 ? null : round(absolute / previous, 4) };
}

function weekdayMeans(series: Series, window: Window, metric: Metric): Map<number, number> {
  const sums = new Map<number, { total: number; count: number }>();
  for (const date of daysOf(window)) {
    const day = series.get(date);
    const value = day ? metricValue(metric, day) : null;
    if (value === null) continue;
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    const entry = sums.get(weekday) ?? { total: 0, count: 0 };
    sums.set(weekday, { total: entry.total + value, count: entry.count + 1 });
  }
  return new Map([...sums].map(([weekday, entry]) => [weekday, entry.total / entry.count]));
}

/** Post days whose value moved in the direction against the baseline mean of the same weekday. */
export function consistentWeekdays(series: Series, baseline: Window, post: Window, metric: Metric, direction: Direction): number {
  const means = weekdayMeans(series, baseline, metric);
  let count = 0;
  for (const date of daysOf(post)) {
    const day = series.get(date);
    const value = day ? metricValue(metric, day) : null;
    const mean = means.get(new Date(`${date}T00:00:00Z`).getUTCDay());
    if (value === null || mean === undefined) continue;
    const worse = metric === 'position' ? value > mean : value < mean;
    const better = metric === 'position' ? value < mean : value > mean;
    if (direction === 'decline' ? worse : better) count += 1;
  }
  return count;
}

export function compareMetric(series: Series, base: Totals, cur: Totals, w: { baseline: Window; post: Window; days: number }, metric: Metric,
  thresholds: MonitoringThresholds): MetricChange {
  const previous = metricValue(metric, base);
  const current = metricValue(metric, cur);
  const daysRequired = Math.ceil((w.days * 5) / 7);
  const { absolute, relative: rawRelative } = change(previous, current);
  const relative = metric === 'position' ? null : rawRelative;
  const empty = { metric, previous, current, absolute, relative, direction: null, material: false, eligible: false, daysConsistent: null, daysRequired };
  if (absolute === null || absolute === 0) return empty;
  const direction = directionOf(metric, absolute);
  const isEligible = eligible(metric, direction, base, cur, minimums(thresholds, w.days, 'site'));
  if (!isEligible || !large(metric, absolute, relative, thresholds)) return { ...empty, direction, eligible: isEligible };
  const daysConsistent = consistentWeekdays(series, w.baseline, w.post, metric, direction);
  return { ...empty, direction, eligible: true, daysConsistent, material: daysConsistent >= daysRequired };
}

/** pagesMoved: whether pages changed materially in both directions (from the contributors), for 'mixed'. */
export function assessSite(series: Series, w: { baseline: Window; post: Window; days: number }, thresholds: MonitoringThresholds,
  pagesMoved: { decline: boolean; improvement: boolean }): SiteAssessment {
  const unavailable = unavailableDays(series, [w.baseline, w.post]);
  const base = totals(series, w.baseline);
  const cur = totals(series, w.post);
  if (!base || !cur) {
    return { outcome: 'insufficient_data', unavailable, baseline: base, post: cur, metrics: [],
      detail: `${unavailable} day${unavailable === 1 ? '' : 's'} of the compared windows ${unavailable === 1 ? 'has' : 'have'} no final Search Console data. Missing days are never treated as zero, so the windows are not compared.` };
  }
  const min = minimums(thresholds, w.days, 'site');
  const metrics = METRICS.map((metric) => compareMetric(series, base, cur, w, metric, thresholds));
  if (Math.max(base.impressions, cur.impressions) < min.impressions && Math.max(base.clicks, cur.clicks) < min.clicks) {
    return { outcome: 'insufficient_data', unavailable, baseline: base, post: cur, metrics,
      detail: `Search volume is too low to separate a change from normal variation: fewer than ${min.impressions} impressions and ${min.clicks} clicks in either ${w.days}-day window.` };
  }
  const material = metrics.filter((item) => item.material);
  const directions = new Set(material.map((item) => item.direction));
  const listed = material.map((item) => `${LABEL[item.metric]} ${item.direction === 'decline' ? (item.metric === 'position' ? 'worsened' : 'declined') : 'improved'}`).join(', ');
  if (directions.size > 1) return { outcome: 'mixed', unavailable, baseline: base, post: cur, metrics, detail: `Changes in both directions: ${listed}.` };
  if (directions.has('decline')) return { outcome: 'decline', unavailable, baseline: base, post: cur, metrics, detail: `Material change: ${listed}.` };
  if (directions.has('improvement')) return { outcome: 'improvement', unavailable, baseline: base, post: cur, metrics, detail: `Material change: ${listed}.` };
  if (pagesMoved.decline && pagesMoved.improvement) {
    return { outcome: 'mixed', unavailable, baseline: base, post: cur, metrics,
      detail: 'Site totals did not change materially, but some pages lost and others gained clicks materially.' };
  }
  return { outcome: 'no_material_change', unavailable, baseline: base, post: cur, metrics,
    detail: 'No site metric changed by more than the thresholds on enough days of the post-update window.' };
}
