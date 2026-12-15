import type { Tone } from '@/src/components/shared/Dot';
import type { Level, MetricChange, MetricResult, Outcome, UpdateKind } from '@/src/lib/api/updatesSchemas';
import type { UpdateTypeFilter } from '../seoParams';
import { formatCount, formatCtr, formatPosition } from '../format';

// Algorithm update wording. The update is Google's announcement; the outcome is Asimply's deterministic comparison of
// this site's Search Console data around it. Nothing here says the update caused a change.

export const KIND_LABELS: Record<UpdateKind, string> = {
  core_update: 'Core update', spam_update: 'Spam update', ranking_update: 'Ranking update', discover_update: 'Discover update',
  crawling_incident: 'Crawling incident', indexing_incident: 'Indexing incident', serving_incident: 'Serving incident', other_incident: 'Incident',
};

export function kindGroup(kind: UpdateKind): Exclude<UpdateTypeFilter, 'all'> {
  if (kind === 'core_update') return 'core';
  if (kind === 'spam_update') return 'spam';
  if (kind.endsWith('_incident')) return 'incident';
  return 'other';
}
export const TYPE_FILTER_LABELS: Record<UpdateTypeFilter, string> = { all: 'All', core: 'Core', spam: 'Spam', incident: 'Incidents', other: 'Other' };

export const OUTCOME_LABELS: Record<Outcome, string> = {
  decline: 'Decline', improvement: 'Improvement', no_material_change: 'No material change', mixed: 'Mixed',
  insufficient_data: 'Insufficient data', pending: 'Pending', not_applicable: 'Not applicable',
};
export const OUTCOME_TONES: Record<Outcome, Tone> = {
  decline: 'critical', improvement: 'success', no_material_change: 'neutral', mixed: 'medium', insufficient_data: 'neutral', pending: 'accent',
  not_applicable: 'neutral',
};
export const STAGE_LABELS = { final: 'Final (28 days)', early: 'Early', preliminary: 'Preliminary', none: '' } as const;
/** The stage, only where it qualifies a result (not for insufficient data or not applicable). */
export function stageText(outcome: Outcome, stage: keyof typeof STAGE_LABELS): string {
  return outcome === 'insufficient_data' || outcome === 'not_applicable' ? '' : STAGE_LABELS[stage];
}

export const LEVEL_LABELS: Record<Level, string> = { observed: 'Observed', supported: 'Supported', possible: 'Possible', insufficient: 'Insufficient data' };
export const LEVEL_HELP: Record<Level, string> = {
  observed: 'Measured or recorded facts.',
  supported: 'Facts that coincide with the measured change. Coinciding is not causing.',
  possible: 'Hypotheses the data is consistent with. Each says how to check it.',
  insufficient: 'Things that matter but that Asimply has no data on.',
};
export const GROUP_LABELS = { immediate: 'Immediate investigation', short_term: 'Short-term improvements', monitoring: 'Monitoring' } as const;
export const EFFORT_LABELS = { low: 'Low effort', medium: 'Medium effort', high: 'High effort' } as const;

/** An assessment of an earlier version of the announcement (for example before Google corrected a date). */
export const REVISED_SINCE = 'Google changed this announcement after the assessment. It is re-assessed after the next synchronization, or on request.';

export type HeadlineMetric = 'clicks' | 'impressions' | 'ctr' | 'position';
export const HEADLINE_LABELS: Record<HeadlineMetric, string> = { clicks: 'Clicks', impressions: 'Impressions', ctr: 'CTR', position: 'Average position' };

export function formatValue(metric: HeadlineMetric, value: number | null | undefined): string {
  if (metric === 'ctr') return formatCtr(value);
  if (metric === 'position') return formatPosition(value);
  return formatCount(value);
}

/** "−866 (−23.5%)"; position shows the change in positions only (higher is worse). */
export function changeLabel(metric: HeadlineMetric, change: MetricChange | undefined): string {
  if (!change || change.absolute === null) return '—';
  const sign = change.absolute > 0 ? '+' : change.absolute < 0 ? '−' : '';
  const size = Math.abs(change.absolute);
  const absolute = metric === 'ctr' ? `${sign}${(size * 100).toFixed(2)} pt` : metric === 'position' ? `${sign}${size.toFixed(1)}` : `${sign}${formatCount(size)}`;
  const percent = metric !== 'position' && change.relative !== null ? ` (${change.relative > 0 ? '+' : change.relative < 0 ? '−' : ''}${Math.abs(change.relative * 100).toFixed(1)}%)` : '';
  return `${absolute}${percent}`;
}

/** Better, worse or the same for the reader (a lower position is better). */
export function deltaDirection(metric: HeadlineMetric, change: MetricChange | undefined): 'better' | 'worse' | 'same' | 'none' {
  if (!change || change.absolute === null) return 'none';
  if (change.absolute === 0) return 'same';
  const up = change.absolute > 0;
  return (metric === 'position' ? !up : up) ? 'better' : 'worse';
}

export const percent = (value: number | null | undefined) =>
  (value === null || value === undefined ? '—' : `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value * 100).toFixed(1)}%`);

/** Why a site metric counts as changed or not. The day check runs only for changes that reach the thresholds. */
export function metricResultText(row: MetricResult | undefined): string {
  if (!row) return '';
  if (row.absolute === 0) return 'No change';
  if (!row.eligible) return 'Below the volume minimums';
  if (!row.material && !row.daysConsistent) return 'Not material · below the change threshold';
  return `${row.material ? 'Material' : 'Not material'} · consistent on ${row.daysConsistent ?? 0} days (${row.daysRequired ?? '—'} needed)`;
}
