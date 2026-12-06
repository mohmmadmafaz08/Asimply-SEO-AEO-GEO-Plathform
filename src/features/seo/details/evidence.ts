import { formatCount, formatCtr, formatPosition } from '../format';

// Turns a recommendation's evidence object (engine output, validated as a JSON record) into labelled rows. Formats
// follow the metric rules: shares and CTRs as percentages, positions with one decimal, missing values as such.

const LABELS: Record<string, string> = {
  ctr: 'CTR', h1: 'H1', bucket_median_ctr: 'Median CTR in this position bucket', bucket_queries: 'Queries in this position bucket',
  threshold_factor: 'Rule threshold (share of the median)', threshold_ratio: 'Rule threshold (share of previous clicks)',
  http_status: 'HTTP status', in_search_queries: 'Appears in Search Console queries', rule_id: 'rule', page_hint: 'Page path signal',
  page_suggests: 'Page suggests', query_intent: 'Query intent (inferred)', query_signals: 'Query signals',
};

export function evidenceLabel(key: string): string {
  const label = LABELS[key] ?? key.replace(/_/g, ' ');
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function formatNumber(key: string, value: number): string {
  if (/ctr|share/.test(key)) return formatCtr(value);
  if (/position/.test(key) && !/bucket|range/.test(key)) return formatPosition(value);
  if (/ratio|factor/.test(key)) return value.toFixed(2);
  return Number.isInteger(value) ? formatCount(value) : value.toFixed(2);
}

export function formatEvidence(key: string, value: unknown): string {
  if (value === null || value === undefined) return 'Not available';
  if (typeof value === 'number') return formatNumber(key, value);
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string') return value || 'Empty';
  if (Array.isArray(value)) {
    if (value.length === 0) return 'None';
    return value.map((item) => (item !== null && typeof item === 'object' && !Array.isArray(item) ? formatObject(item as Record<string, unknown>)
      : formatEvidence(key, item))).join(value.some((item) => typeof item === 'object') ? '; ' : ', ');
  }
  if (typeof value === 'object') return formatObject(value as Record<string, unknown>);
  return String(value);
}

function formatObject(value: Record<string, unknown>): string {
  return Object.entries(value).filter(([key]) => key !== 'id').map(([key, item]) => `${evidenceLabel(key).toLowerCase()} ${formatEvidence(key, item)}`).join(', ');
}

export function evidenceRows(evidence: Record<string, unknown>): { key: string; label: string; value: string }[] {
  return Object.entries(evidence).map(([key, value]) => ({ key, label: evidenceLabel(key), value: formatEvidence(key, value) }));
}
