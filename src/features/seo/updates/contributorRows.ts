import type { AssessmentResult, Contributor, MetricChange } from '@/src/lib/api/updatesSchemas';
import { type HeadlineMetric, HEADLINE_LABELS } from './format';

// Rows of the "Where it changed" table (pure). The server marks material changes; the browser only ranks and labels them.

export type Dimension = 'pages' | 'sections' | 'queries' | 'keywords' | 'topics' | 'devices' | 'countries';
export const DIMENSION_LABELS: Record<Dimension, string> = { pages: 'Pages', sections: 'Sections', queries: 'Queries', keywords: 'Saved keywords',
  topics: 'Topics', devices: 'Devices', countries: 'Countries' };
const MAX_ROWS = 15;

export function dimensionRows(result: AssessmentResult, dimension: Dimension): Contributor[] {
  if (dimension === 'keywords') return (result.keywords ?? []).map((row) => ({ ...row, label: row.keyword }));
  return result.contributors?.[dimension] ?? [];
}

/** Computed from the two values, so it also works for assessments stored without per-metric changes. */
export function rowChange(row: Contributor, metric: HeadlineMetric): MetricChange {
  const previous = row.previous[metric];
  const current = row.current[metric];
  if (previous === null || current === null) return { previous, current, absolute: null, relative: null };
  const absolute = current - previous;
  return { previous, current, absolute, relative: metric === 'position' || previous === 0 ? null : absolute / previous };
}

/**
 * The largest changes of the metric, material ones first: a page of two impressions moving 40 positions does not outrank
 * a real loss. Rows without a change in the metric are left out.
 */
export function rankRows(rows: Contributor[], metric: HeadlineMetric): Contributor[] {
  const material = (row: Contributor) => row.changes.some((change) => change.metric === metric && change.material);
  const size = (row: Contributor) => Math.abs(rowChange(row, metric).absolute ?? 0);
  return rows.filter((row) => size(row) > 0).sort((a, b) => Number(material(b)) - Number(material(a)) || size(b) - size(a)).slice(0, MAX_ROWS);
}

/** "Clicks and CTR declined; position improved", or a dash. */
export function materialText(row: Contributor): string {
  const names = (direction: 'decline' | 'improvement') => row.changes.filter((change) => change.material && change.direction === direction)
    .map((change) => (change.metric === 'ctr' ? 'CTR' : HEADLINE_LABELS[change.metric].toLowerCase())).join(', ');
  const down = names('decline');
  const up = names('improvement');
  const text = [down && `${down} declined`, up && `${up} improved`].filter(Boolean).join('; ');
  return text ? text[0].toUpperCase() + text.slice(1) : '—';
}

/** Google leaves out rare queries, so query rows never explain the whole change: says how much they cover. */
export function queryShare(result: AssessmentResult): string | null {
  const listed = result.query_clicks;
  const site = result.headline?.clicks;
  if (!listed || !site?.previous || !site.current) return 'Google leaves out rare queries, so these rows do not explain the whole change.';
  const share = (part: number, total: number) => Math.min(100, Math.round((part / total) * 100));
  return `Google leaves out rare queries: query rows cover ${share(listed.previous, site.previous)}% of site clicks before and ${share(listed.current, site.current)}% after, so they do not explain the whole change.`;
}