import type { AnalysisRun } from '@/src/lib/api/analysisApi';
import type { FindingFilters as QueryFilters } from '@/src/lib/api/auditApi';
import type { AuditPageDetail, EvidenceLevel, FindingAttribution, FindingCategory, FindingSeverity } from '@/src/lib/api/auditSchemas';

// Display helpers for the Website Audit. Filtering, sorting, counting and pagination happen on the
// server (audit_* RPCs); nothing here derives a number from a partial list.

/** Most severe first. These are the only levels the audit engine produces. */
export const SEVERITIES: FindingSeverity[] = ['critical', 'high', 'medium', 'low'];

export const SEVERITY_LABELS: Record<FindingSeverity, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

/** Every category the rule engines store (homepage, page and site rules), in display order. */
export const CATEGORIES: FindingCategory[] = [
  'availability', 'indexability', 'canonical', 'metadata', 'headings', 'content', 'links', 'structured_data', 'international',
];

/** The categories the homepage engine (M2) checks: a homepage run never assessed the others. */
export const HOMEPAGE_CATEGORIES: FindingCategory[] = ['availability', 'metadata', 'headings', 'content', 'links'];

export const CATEGORY_LABELS: Record<FindingCategory, string> = {
  availability: 'HTTP accessibility',
  indexability: 'Indexability',
  canonical: 'Canonical links',
  metadata: 'Metadata',
  headings: 'Heading structure',
  content: 'Content',
  links: 'Internal linking',
  structured_data: 'Structured data',
  international: 'Language versions',
};

/** Who a finding is about: only "website" findings are issues of the site; the rest are analysis limitations. */
export const ATTRIBUTION_LABELS: Record<FindingAttribution, string> = {
  website: 'Website issue',
  provider: 'Analysis limitation: page rendering service',
  crawler_policy: 'Analysis limitation: crawler safety rules',
  unknown: 'Analysis limitation: cause unknown',
};

export type SeverityCounts = Record<FindingSeverity, number> & { total: number };

/** Severity counts from a server-side count map (missing severities are zero). */
export function severityCountsFrom(bySeverity: Partial<Record<string, number>>): SeverityCounts {
  const counts: SeverityCounts = { critical: 0, high: 0, medium: 0, low: 0, total: 0 };
  for (const severity of SEVERITIES) {
    counts[severity] = bySeverity[severity] ?? 0;
    counts.total += counts[severity];
  }
  return counts;
}

export type FindingSort = 'severity' | 'title';
/** Website issues, analysis limitations, or both (null). */
export type FindingSource = 'website' | 'limitations' | null;

/** Page findings (one page each) or site-wide findings (across pages); null for both. */
export type FindingOrigin = 'page_rule' | 'site_rule' | null;

export type FindingFilters = {
  query: string;
  severities: FindingSeverity[];
  categories: FindingCategory[];
  source: FindingSource;
  origin: FindingOrigin;
  rules: string[];
  evidence: EvidenceLevel[];
  sort: FindingSort;
};

export const EMPTY_FILTERS: FindingFilters = {
  query: '', severities: [], categories: [], source: null, origin: null, rules: [], evidence: [], sort: 'severity',
};

/** Filters narrowing the list besides the search box and the source switch (the "Filters (n)" count). */
export function refinementCount(filters: FindingFilters): number {
  return filters.severities.length + filters.categories.length + filters.rules.length + filters.evidence.length + (filters.origin ? 1 : 0);
}

export function hasActiveFilters(filters: FindingFilters): boolean {
  return filters.query.trim() !== '' || filters.source !== null || refinementCount(filters) > 0;
}

export const LIMITATION_ATTRIBUTIONS: FindingAttribution[] = ['provider', 'crawler_policy', 'unknown'];

/**
 * The server query for the UI filters. Every filter, the evidence level included, is applied by the server to the whole
 * result set (never to a loaded page). Lists are sorted so equal filters share one cache entry.
 */
export function findingQuery(filters: FindingFilters): QueryFilters {
  return {
    q: filters.query.trim() || undefined,
    severity: [...filters.severities].sort(),
    category: [...filters.categories].sort(),
    attribution: filters.source === 'website' ? ['website'] : filters.source === 'limitations' ? LIMITATION_ATTRIBUTIONS : undefined,
    origin: filters.origin ?? undefined,
    rule: [...filters.rules].sort(),
    evidence: [...filters.evidence].sort(),
  };
}

/** Number of pages for a total, or null while the dataset can still change (a live run). */
export function pageCount(total: number, pageSize: number, snapshot: 'final' | 'live'): number | null {
  return snapshot === 'live' ? null : Math.max(1, Math.ceil(total / pageSize));
}

/** Character count as the audit rules measure it (JavaScript string length). Null when absent. */
export function characterCount(value: string | null): number | null {
  return value === null ? null : value.length;
}

export type HeadingNode = { index: number; level: number; text: string; depth: number };

/**
 * Headings in document order with a display depth. Depth follows the actual levels
 * (H1 = 0 ... H6 = 5) so a skipped level stays visible instead of being smoothed over.
 */
export function headingOutline(headings: AuditPageDetail['headings']): HeadingNode[] {
  return headings.map((heading, index) => ({
    index,
    level: heading.level,
    text: heading.text,
    depth: Math.min(Math.max(heading.level, 1), 6) - 1,
  }));
}

/** The heading a headings.level_skipped finding's evidence names, as an index into the outline. */
export function flaggedHeadingIndexes(headings: AuditPageDetail['headings'], evidence: unknown[]): Set<number> {
  const flagged = new Set<number>();
  for (const item of evidence) {
    if (typeof item !== 'object' || item === null) continue;
    const { heading: text, to_level: level } = item as Record<string, unknown>;
    if (typeof text !== 'string' || typeof level !== 'number') continue;
    const index = headings.findIndex((heading) => heading.text === text && heading.level === level);
    if (index >= 0) flagged.add(index);
  }
  return flagged;
}

/** Execution time from start to finish, or null when the run has not both started and finished. */
export function runDurationMs(run: Pick<AnalysisRun, 'startedAt' | 'finishedAt'>): number | null {
  if (!run.startedAt || !run.finishedAt) return null;
  const ms = Date.parse(run.finishedAt) - Date.parse(run.startedAt);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

export function formatDuration(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 1000) return `${ms} ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)} s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes} min ${Math.round(seconds - minutes * 60)} s`;
}

/** A short, stable reference for a run, derived from its ID. */
export function runReference(runId: string): string {
  return `#${runId.replace(/-/g, '').slice(0, 8)}`;
}

export const SCOPE_LABELS: Record<AnalysisRun['scope'], string> = {
  homepage: 'Homepage only',
  site: 'Website',
};

export const STATUS_LABELS: Record<AnalysisRun['status'], string> = {
  queued: 'Queued',
  running: 'Running',
  succeeded: 'Succeeded',
  failed: 'Failed',
};

/**
 * The run whose results are shown: the requested run when given, otherwise the latest
 * successful run. A requested run is "historical" when it is not the latest success.
 */
export function selectRun(
  latestSucceeded: AnalysisRun | null,
  requestedRunId: string | null,
): { runId: string | null; isHistorical: boolean } {
  if (requestedRunId) return { runId: requestedRunId, isHistorical: requestedRunId !== latestSucceeded?.id };
  return { runId: latestSucceeded?.id ?? null, isHistorical: false };
}
