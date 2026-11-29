import type { AnalysisRun } from '@/src/lib/api/analysisApi';
import type { AuditFinding, AuditPage, FindingCategory, FindingSeverity } from '@/src/lib/api/auditApi';

/** Most severe first. These are the only levels the audit engine produces. */
export const SEVERITIES: FindingSeverity[] = ['critical', 'high', 'medium', 'low'];

export const SEVERITY_LABELS: Record<FindingSeverity, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

/** The categories the implemented rules use, in display order. */
export const CATEGORIES: FindingCategory[] = ['availability', 'metadata', 'headings', 'links', 'content'];

export const CATEGORY_LABELS: Record<FindingCategory, string> = {
  availability: 'HTTP accessibility',
  metadata: 'Metadata',
  headings: 'Heading structure',
  links: 'Internal linking',
  content: 'Content',
};

export type SeverityCounts = Record<FindingSeverity, number> & { total: number };

export function severityCounts(findings: Pick<AuditFinding, 'severity'>[]): SeverityCounts {
  const counts: SeverityCounts = { critical: 0, high: 0, medium: 0, low: 0, total: 0 };
  for (const finding of findings) {
    counts[finding.severity] += 1;
    counts.total += 1;
  }
  return counts;
}

/** Categories with at least one finding, in display order, with their counts. */
export function categoryCounts(findings: Pick<AuditFinding, 'category'>[]): { category: FindingCategory; count: number }[] {
  return CATEGORIES
    .map((category) => ({ category, count: findings.filter((finding) => finding.category === category).length }))
    .filter((entry) => entry.count > 0);
}

export type FindingSort = 'severity' | 'title';

export type FindingFilters = {
  query: string;
  severities: FindingSeverity[];
  categories: FindingCategory[];
  sort: FindingSort;
};

export const EMPTY_FILTERS: FindingFilters = { query: '', severities: [], categories: [], sort: 'severity' };

export function hasActiveFilters(filters: FindingFilters): boolean {
  return filters.query.trim() !== '' || filters.severities.length > 0 || filters.categories.length > 0;
}

function severityRank(severity: FindingSeverity): number {
  return SEVERITIES.indexOf(severity);
}

/** Deterministic order: severity, then title, then affected URL, then ID. */
export function compareFindings(a: AuditFinding, b: AuditFinding, sort: FindingSort = 'severity'): number {
  const bySeverity = severityRank(a.severity) - severityRank(b.severity);
  const byTitle = a.title.localeCompare(b.title, 'en');
  const primary = sort === 'severity' ? bySeverity || byTitle : byTitle || bySeverity;
  return primary || a.pageUrl.localeCompare(b.pageUrl, 'en') || a.id.localeCompare(b.id);
}

/** Search (issue title or affected URL), severity and category filters, then sorting. */
export function applyFindingFilters(findings: AuditFinding[], filters: FindingFilters): AuditFinding[] {
  const query = filters.query.trim().toLowerCase();
  return findings
    .filter((finding) =>
      !query || finding.title.toLowerCase().includes(query) || finding.pageUrl.toLowerCase().includes(query))
    .filter((finding) => filters.severities.length === 0 || filters.severities.includes(finding.severity))
    .filter((finding) => filters.categories.length === 0 || filters.categories.includes(finding.category))
    .sort((a, b) => compareFindings(a, b, filters.sort));
}

/** The most severe findings first, for previews. */
export function prioritizedFindings(findings: AuditFinding[], limit: number): AuditFinding[] {
  return [...findings].sort((a, b) => compareFindings(a, b)).slice(0, limit);
}

export type PageSlice<T> = { items: T[]; page: number; pageCount: number; total: number };

export function paginate<T>(items: T[], page: number, pageSize: number): PageSlice<T> {
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const current = Math.min(Math.max(1, Math.floor(page) || 1), pageCount);
  return {
    items: items.slice((current - 1) * pageSize, current * pageSize),
    page: current,
    pageCount,
    total: items.length,
  };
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
export function headingOutline(headings: AuditPage['headings']): HeadingNode[] {
  return headings.map((heading, index) => ({
    index,
    level: heading.level,
    text: heading.text,
    depth: Math.min(Math.max(heading.level, 1), 6) - 1,
  }));
}

/** Heading indexes named by a heading finding's evidence (e.g. headings.level_skipped). */
export function flaggedHeadingIndexes(headings: AuditPage['headings'], findings: AuditFinding[]): Set<number> {
  const flagged = new Set<number>();
  for (const finding of findings) {
    if (finding.category !== 'headings') continue;
    const text = finding.evidence.heading;
    const level = finding.evidence.to_level;
    if (typeof text !== 'string' || typeof level !== 'number') continue;
    const index = headings.findIndex((heading) => heading.text === text && heading.level === level);
    if (index >= 0) flagged.add(index);
  }
  return flagged;
}

export function findingsPerPage(findings: Pick<AuditFinding, 'pageId'>[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const finding of findings) counts.set(finding.pageId, (counts.get(finding.pageId) ?? 0) + 1);
  return counts;
}

export type PageSort = 'url' | 'findings' | 'words';
export type PageFilters = { query: string; onlyWithFindings: boolean; sort: PageSort };
export const EMPTY_PAGE_FILTERS: PageFilters = { query: '', onlyWithFindings: false, sort: 'url' };

/** Search by URL or title, optionally only pages with findings, sorted deterministically. */
export function applyPageFilters(pages: AuditPage[], findingCounts: Map<string, number>, filters: PageFilters): AuditPage[] {
  const query = filters.query.trim().toLowerCase();
  const count = (page: AuditPage) => findingCounts.get(page.id) ?? 0;
  return pages
    .filter((page) => !query || page.url.toLowerCase().includes(query) || (page.title ?? '').toLowerCase().includes(query))
    .filter((page) => !filters.onlyWithFindings || count(page) > 0)
    .sort((a, b) => {
      const primary = filters.sort === 'findings' ? count(b) - count(a)
        : filters.sort === 'words' ? b.wordCount - a.wordCount : 0;
      return primary || a.url.localeCompare(b.url, 'en') || a.id.localeCompare(b.id);
    });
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
