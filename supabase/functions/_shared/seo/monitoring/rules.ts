// Deterministic change detection for one metric of one subject (monitor-v1, pure). A change is an event only when all
// of these hold, so isolated or low-volume fluctuations are not reported:
// * both 7-day windows are complete (no unavailable day);
// * the subject has an established volume (a decline needs the minimum in the baseline week, an improvement in the
//   current week plus the absolute floor in the baseline week; CTR and position need the minimum impressions in both,
//   CTR also the clicks minimum in one of them);
// * the change reaches the relative threshold and the fixed absolute floor (position: the position threshold);
// * it holds on at least 5 of the 7 days compared with the same weekday a week earlier.
// Persistence: "sustained_28_days" when the last 28 days against the 28 before show the same change.
import { type Metric, type Series, type Totals, type Window, daysOf, dailyValues, metricValue, round, totals } from './series.ts';
import { ABSOLUTE_FLOORS, MIN_CONSISTENT_DAYS, type MonitoringThresholds } from './thresholds.ts';
import { addDays } from '../sync/plan.ts';

export type Direction = 'decline' | 'improvement';
export type Severity = 'high' | 'medium' | 'low';
export type Persistence = 'this_week' | 'sustained_28_days';
export type Minimums = { clicks: number; impressions: number };

export type Windows = { current: Window; baseline: Window; current28: Window; baseline28: Window };

export type Change = {
  metric: Metric;
  direction: Direction;
  previous: number;
  current: number;
  absolute: number;
  relative: number | null;
  daysConsistent: number;
  persistence: Persistence;
  severity: Severity;
  severityBasis: string;
  sustained: { previous: number; current: number; absolute: number; relative: number | null } | null;
  daily: { current: { date: string; value: number | null }[]; baseline: { date: string; value: number | null }[] };
};

/** evaluable: both windows complete (an active event may be cleared); change: the detected event, if any. */
export type CheckResult = { evaluable: boolean; change: Change | null };

const LABEL: Record<Metric, string> = { clicks: 'Clicks', impressions: 'Impressions', ctr: 'CTR', position: 'Average position' };

export function directionOf(metric: Metric, absolute: number): Direction {
  // A higher average position number is a worse position.
  if (metric === 'position') return absolute > 0 ? 'decline' : 'improvement';
  return absolute < 0 ? 'decline' : 'improvement';
}

export function eligible(metric: Metric, direction: Direction, base: Totals, cur: Totals, min: Minimums): boolean {
  if (metric === 'clicks') return direction === 'decline' ? base.clicks >= min.clicks : cur.clicks >= min.clicks && base.clicks >= ABSOLUTE_FLOORS.clicks;
  if (metric === 'impressions') {
    return direction === 'decline' ? base.impressions >= min.impressions
      : cur.impressions >= min.impressions && base.impressions >= ABSOLUTE_FLOORS.impressions;
  }
  const volume = base.impressions >= min.impressions && cur.impressions >= min.impressions;
  // CTR is a ratio of clicks: it also needs the clicks minimum in one of the two weeks.
  return metric === 'ctr' ? volume && Math.max(base.clicks, cur.clicks) >= min.clicks : volume;
}

export function large(metric: Metric, absolute: number, relative: number | null, thresholds: MonitoringThresholds): boolean {
  if (metric === 'position') return Math.abs(absolute) >= thresholds.position_change;
  return relative !== null && Math.abs(relative) >= thresholds.change_ratio && Math.abs(absolute) >= ABSOLUTE_FLOORS[metric];
}

function moved(metric: Metric, direction: Direction, now: number | null, before: number | null): boolean {
  if (now === null || before === null) return false;
  const worse = metric === 'position' ? now > before : now < before;
  const better = metric === 'position' ? now < before : now > before;
  return direction === 'decline' ? worse : better;
}

export function consistentDays(series: Series, current: Window, metric: Metric, direction: Direction): number {
  let count = 0;
  for (const date of daysOf(current)) {
    const now = series.get(date);
    const before = series.get(addDays(date, -7));
    if (now && before && moved(metric, direction, metricValue(metric, now), metricValue(metric, before))) count += 1;
  }
  return count;
}

function sustainedChange(series: Series, w: Windows, metric: Metric, direction: Direction, min: Minimums, thresholds: MonitoringThresholds) {
  const cur = totals(series, w.current28);
  const base = totals(series, w.baseline28);
  if (!cur || !base) return null;
  const previous = metricValue(metric, base);
  const current = metricValue(metric, cur);
  if (previous === null || current === null) return null;
  const absolute = round(current - previous, 6);
  const relative = metric === 'position' || previous === 0 ? null : round(absolute / previous, 4);
  const holds = absolute !== 0 && directionOf(metric, absolute) === direction && eligible(metric, direction, base, cur, min)
    && large(metric, absolute, relative, thresholds);
  return { holds, value: { previous, current, absolute, relative } };
}

export function severityOf(metric: Metric, absolute: number, relative: number | null, sustained: boolean, thresholds: MonitoringThresholds) {
  const ratio = metric === 'position' ? Math.abs(absolute) / thresholds.position_change : Math.abs(relative ?? 0);
  const [high, medium] = metric === 'position' ? [3, 2] : [0.5, 0.35];
  const unit = metric === 'position' ? `${round(Math.abs(absolute), 1)} positions` : `${Math.round(Math.abs(relative ?? 0) * 100)}%`;
  const highCut = metric === 'position' ? `${round(thresholds.position_change * high, 1)} positions` : '50%';
  const mediumCut = metric === 'position' ? `${round(thresholds.position_change * medium, 1)} positions` : '35%';
  if (ratio >= high) return { severity: 'high' as Severity, basis: `High: a change of ${unit} (at least ${highCut}).` };
  if (sustained && ratio >= medium) {
    return { severity: 'high' as Severity, basis: `High: a change of ${unit} (at least ${mediumCut}) that also holds over 28 days.` };
  }
  if (ratio >= medium) return { severity: 'medium' as Severity, basis: `Medium: a change of ${unit} (at least ${mediumCut}).` };
  if (sustained) return { severity: 'medium' as Severity, basis: `Medium: a change of ${unit} that also holds over 28 days.` };
  return { severity: 'low' as Severity, basis: `Low: a change of ${unit}, above the threshold but below ${mediumCut}, this week only.` };
}

export function checkMetric(series: Series, w: Windows, metric: Metric, min: Minimums, thresholds: MonitoringThresholds): CheckResult {
  const cur = totals(series, w.current);
  const base = totals(series, w.baseline);
  if (!cur || !base) return { evaluable: false, change: null };
  const previous = metricValue(metric, base);
  const current = metricValue(metric, cur);
  if (previous === null || current === null) return { evaluable: true, change: null };
  const absolute = round(current - previous, 6);
  if (absolute === 0) return { evaluable: true, change: null };
  const direction = directionOf(metric, absolute);
  const relative = metric === 'position' || previous === 0 ? null : round(absolute / previous, 4);
  if (!eligible(metric, direction, base, cur, min) || !large(metric, absolute, relative, thresholds)) return { evaluable: true, change: null };
  const daysConsistent = consistentDays(series, w.current, metric, direction);
  if (daysConsistent < MIN_CONSISTENT_DAYS) return { evaluable: true, change: null };
  const long = sustainedChange(series, w, metric, direction, min, thresholds);
  const sustained = long?.holds ?? false;
  const { severity, basis } = severityOf(metric, absolute, relative, sustained, thresholds);
  return {
    evaluable: true,
    change: {
      metric, direction, previous, current, absolute, relative, daysConsistent, severity,
      severityBasis: `${LABEL[metric]} ${direction === 'decline' ? 'declined' : 'improved'}. ${basis}`.slice(0, 400),
      persistence: sustained ? 'sustained_28_days' : 'this_week',
      sustained: long?.value ?? null,
      daily: { current: dailyValues(series, w.current, metric), baseline: dailyValues(series, w.baseline, metric) },
    },
  };
}
