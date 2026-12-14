import type { Tone } from '@/src/components/shared/Dot';
import type { EventMetric, EventStatus, Frequency, MonitoringStatus, PerformanceEvent } from '@/src/lib/api/monitoringSchemas';
import { formatCount, formatCtr, formatPosition } from '../format';

// Monitoring wording. Values are Search Console's (measured); the change is computed by the server's rules. Nothing
// here names a cause: an alert says what changed, when and against which baseline.

export const METRIC_LABELS: Record<EventMetric, string> = { clicks: 'Clicks', impressions: 'Impressions', ctr: 'CTR', position: 'Average position' };

export const STATUS_LABELS: Record<EventStatus, string> = { new: 'New', investigating: 'Investigating', resolved: 'Resolved', ignored: 'Ignored' };
export const STATUS_TONES: Record<EventStatus, Tone> = { new: 'accent', investigating: 'medium', resolved: 'success', ignored: 'neutral' };

export const FREQUENCY_LABELS: Record<Frequency, string> = { daily: 'Daily', every_3_days: 'Every 3 days', weekly: 'Weekly' };

export const OUTCOME_LABELS: Record<NonNullable<MonitoringStatus['evaluation']>['outcome'], string> = {
  evaluated: 'Evaluated', insufficient_history: 'Not enough history yet', incomplete_data: 'Incomplete data', no_data: 'No data yet',
};

export function formatMetricValue(metric: EventMetric, value: number | null | undefined): string {
  if (metric === 'ctr') return formatCtr(value);
  if (metric === 'position') return formatPosition(value);
  return formatCount(value);
}

/** "declined" or "improved"; for position, a higher number is a decline (worse) and reads "worsened". */
export function verb(event: Pick<PerformanceEvent, 'metric' | 'direction'>): string {
  if (event.direction === 'improvement') return 'improved';
  return event.metric === 'position' ? 'worsened' : 'declined';
}

export function subjectText(event: Pick<PerformanceEvent, 'scope' | 'query' | 'page'>): string {
  if (event.scope === 'site') return 'the whole site';
  if (event.scope === 'query') return `“${event.query ?? 'a query'}”`;
  return event.page ?? 'a page';
}

export function eventTitle(event: PerformanceEvent): string {
  return `${METRIC_LABELS[event.metric]} ${verb(event)} for ${subjectText(event)}`;
}

/** The absolute change and the percentage change: "−175 (−66.0%)". The percentage is omitted where it is not meaningful
 * (position, zero baseline). */
export function changeAmount(event: PerformanceEvent): string {
  const { metric } = event;
  const sign = event.absolute_change > 0 ? '+' : event.absolute_change < 0 ? '−' : '';
  const magnitude = Math.abs(event.absolute_change);
  const absolute = metric === 'ctr' ? `${sign}${(magnitude * 100).toFixed(2)} pt` : metric === 'position' ? `${sign}${magnitude.toFixed(1)}`
    : `${sign}${formatCount(magnitude)}`;
  const percent = metric !== 'position' && event.relative_change !== null
    ? ` (${event.relative_change > 0 ? '+' : '−'}${Math.abs(event.relative_change * 100).toFixed(1)}%)` : '';
  return `${absolute}${percent}`;
}

/** "280 → 105 · −175 (−62.5%)". */
export function changeText(event: PerformanceEvent): string {
  return `${formatMetricValue(event.metric, event.previous_value)} → ${formatMetricValue(event.metric, event.current_value)} · ${changeAmount(event)}`;
}

export const PERSISTENCE_TEXT = {
  this_week: 'This week only so far',
  sustained_28_days: 'Also holds over 28 days',
} as const;

export function scopeText(scope: PerformanceEvent['scope'], monitored: boolean): string {
  const base = scope === 'site' ? 'Whole site' : scope === 'page' ? 'Page' : 'Query';
  return monitored ? `${base} · monitored` : base;
}
