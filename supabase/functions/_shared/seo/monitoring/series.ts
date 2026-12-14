// Comparison windows and metric arithmetic (pure). A day is either measured (values, possibly zero) or unavailable
// (null: not fetched, or a truncated response that may be missing rows). Unavailable days are never treated as zero:
// a window with one unavailable day is incomplete and is not evaluated.
import { addDays } from '../sync/plan.ts';
import type { SiteDay, Subject } from './inputs.ts';

export type Metric = 'clicks' | 'impressions' | 'ctr' | 'position';
export const METRICS: Metric[] = ['clicks', 'impressions', 'ctr', 'position'];

export type DayValue = { clicks: number; impressions: number; position: number | null };
export type Series = Map<string, DayValue | null>;
export type Window = { start: string; end: string };
export type Totals = { clicks: number; impressions: number; position: number | null };

/** current = the 7 final days ending at end; baseline = the 7 days before (same weekdays). Long: 28 vs the 28 before. */
export function windows(end: string) {
  return {
    current: { start: addDays(end, -6), end },
    baseline: { start: addDays(end, -13), end: addDays(end, -7) },
    current28: { start: addDays(end, -27), end },
    baseline28: { start: addDays(end, -55), end: addDays(end, -28) },
  };
}

export function daysOf(window: Window): string[] {
  const days: string[] = [];
  for (let day = window.start; day <= window.end; day = addDays(day, 1)) days.push(day);
  return days;
}

export function siteSeries(site: SiteDay[]): Series {
  const series: Series = new Map();
  for (const day of site) {
    series.set(day.date, day.fetched ? { clicks: day.clicks ?? 0, impressions: day.impressions ?? 0, position: day.position } : null);
  }
  return series;
}

/** Days on which a dimension set was fetched completely (untruncated). */
export function completeDays(coverage: { date: string; truncated: boolean }[] | undefined): Set<string> {
  return new Set((coverage ?? []).filter((day) => !day.truncated).map((day) => day.date));
}

/** A subject's series: on a completely fetched day a missing row is a measured zero (Google omits rows with no
 * impressions); on any other day the value is unavailable. */
export function subjectSeries(subject: Subject, complete: Set<string>, allDays: string[]): Series {
  const rows = new Map(subject.days.map((day) => [day.date, day]));
  const series: Series = new Map();
  for (const date of allDays) {
    if (!complete.has(date)) {
      series.set(date, null);
      continue;
    }
    const row = rows.get(date);
    series.set(date, row ? { clicks: row.clicks, impressions: row.impressions, position: row.position } : { clicks: 0, impressions: 0, position: null });
  }
  return series;
}

/** Totals of a window, or null when any day of it is unavailable. Position is weighted by impressions. */
export function totals(series: Series, window: Window): Totals | null {
  let clicks = 0;
  let impressions = 0;
  let weighted = 0;
  let weight = 0;
  for (const date of daysOf(window)) {
    const value = series.get(date);
    if (!value) return null;
    clicks += value.clicks;
    impressions += value.impressions;
    if (value.position !== null && value.impressions > 0) {
      weighted += value.position * value.impressions;
      weight += value.impressions;
    }
  }
  return { clicks, impressions, position: weight > 0 ? round(weighted / weight, 2) : null };
}

/** A metric's value: CTR = clicks / impressions (null without impressions), position as weighted. */
export function metricValue(metric: Metric, value: Totals | DayValue): number | null {
  if (metric === 'clicks') return value.clicks;
  if (metric === 'impressions') return value.impressions;
  if (metric === 'ctr') return value.impressions > 0 ? round(value.clicks / value.impressions, 6) : null;
  return value.impressions > 0 ? value.position : null;
}

/** The daily values of a window for charts and evidence (null = unavailable). */
export function dailyValues(series: Series, window: Window, metric: Metric): { date: string; value: number | null }[] {
  return daysOf(window).map((date) => {
    const value = series.get(date);
    return { date, value: value ? metricValue(metric, value) : null };
  });
}

export function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
