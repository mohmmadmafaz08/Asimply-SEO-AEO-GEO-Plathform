// Test double of public.audit_compare over synthetic rows (tests only, never app code): every class once or more,
// website findings and analysis limitations, between runs.older (baseline) and runs.latest (current). Current-side
// ids are the latest run's fixture findings and page, so detail panels load real fixture rows; baseline-only findings
// are served for the older run by compareBaseFinding. The server's behaviour is tested against the database by
// supabase/tests/audit_compare_test.sql.
import type { ComparisonItem } from '../../src/lib/api/auditLinkSchemas.ts';
import type { AuditFindingDetail } from '../../src/lib/api/auditSchemas.ts';
import { HOME_PAGE, OLDER_PAGE, OLDER_RUN, runs } from './audit-fixtures.ts';

type Args = Record<string, unknown>;
export const BASE_RUN = runs.older.id;
export const CURRENT_RUN = runs.latest.id;
const fp = (digit: string) => digit.repeat(64);
const PAGE = 'https://fixture.example/';
/** Fixture finding ids of the latest run (audit-fixtures.ts) and baseline-only ids (below). */
const CURRENT = { http503: 'f0000001-0000-4000-8000-000000000001', title: 'f0000002-0000-4000-8000-000000000002',
  description: 'f0000003-0000-4000-8000-000000000003', headings: 'f0000005-0000-4000-8000-000000000005' };
const BASE = { title: 'b0000001-0000-4000-8000-000000000001', headings: 'b0000002-0000-4000-8000-000000000002',
  long: 'b0000003-0000-4000-8000-000000000003', notFound: 'b0000004-0000-4000-8000-000000000004', thin: 'b0000005-0000-4000-8000-000000000005',
  timeout: 'b0000006-0000-4000-8000-000000000006' };

const item = (overrides: Partial<ComparisonItem> & Pick<ComparisonItem, 'fingerprint' | 'class' | 'title'>): ComparisonItem => ({
  basis: null, reason: null, rule_id: 'metadata.title.missing', base_rule_version: 1, rule_version: 1, severity: 'medium', category: 'metadata',
  scope: 'page', page_url: PAGE, base_attribution: 'website', attribution: 'website', base_finding_id: null, finding_id: null,
  base_page_id: null, page_id: null, other_page_id: null, base_evidence_level: null, evidence_level: null, ...overrides,
});
const baseOnly = { attribution: null, rule_version: null, base_page_id: OLDER_PAGE } as const;
const currentOnly = { base_attribution: null, base_rule_version: null, page_id: HOME_PAGE } as const;

export const COMPARISON_ITEMS: ComparisonItem[] = [
  item({ fingerprint: fp('1'), class: 'new', title: 'Meta description is missing', basis: 'page_reassessed', rule_id: 'metadata.description.missing',
    ...currentOnly, finding_id: CURRENT.description, other_page_id: OLDER_PAGE, evidence_level: 'observed' }),
  item({ fingerprint: fp('2'), class: 'not_comparable_new', title: 'Rendering service could not load the page', reason: 'rule_not_executed',
    rule_id: 'availability.fetch_failed', category: 'availability', ...currentOnly, attribution: 'provider', finding_id: CURRENT.http503,
    other_page_id: OLDER_PAGE }),
  item({ fingerprint: fp('3'), class: 'persistent', title: 'Page title is missing', severity: 'high', base_finding_id: BASE.title,
    finding_id: CURRENT.title, base_page_id: OLDER_PAGE, page_id: HOME_PAGE, base_evidence_level: 'observed', evidence_level: 'observed' }),
  item({ fingerprint: fp('4'), class: 'rule_changed', title: 'Heading levels are skipped', rule_id: 'headings.level_skipped', category: 'headings',
    severity: 'low', rule_version: 2, base_finding_id: BASE.headings, finding_id: CURRENT.headings, base_page_id: OLDER_PAGE, page_id: HOME_PAGE }),
  item({ fingerprint: fp('5'), class: 'resolved', title: 'Page title is too long', basis: 'signals_collected', rule_id: 'metadata.title.long',
    ...baseOnly, base_finding_id: BASE.long, other_page_id: HOME_PAGE }),
  item({ fingerprint: fp('6'), class: 'superseded', title: 'Page not found', basis: 'different_failure', rule_id: 'availability.not_found',
    category: 'availability', severity: 'high', ...baseOnly, base_finding_id: BASE.notFound, other_page_id: HOME_PAGE }),
  item({ fingerprint: fp('7'), class: 'not_reassessed', title: 'Little text content', reason: 'page_not_2xx', rule_id: 'content.thin',
    category: 'content', severity: 'low', ...baseOnly, base_finding_id: BASE.thin, other_page_id: HOME_PAGE }),
  item({ fingerprint: fp('8'), class: 'not_reassessed', title: 'Rendering timed out', reason: 'a_future_reason', rule_id: 'availability.fetch_failed',
    category: 'availability', ...baseOnly, base_attribution: 'provider', base_finding_id: BASE.timeout }),
  // 20 more website rows (more than one page of 25): baseline pages the current analysis did not crawl.
  ...Array.from({ length: 20 }, (_, index) => item({
    fingerprint: (index + 10).toString(16).padStart(2, '0').repeat(32), class: 'not_reassessed', title: `Heading missing on page ${index + 1}`,
    reason: 'page_not_crawled', rule_id: 'headings.h1.missing', category: 'headings', severity: 'low', ...baseOnly,
    page_url: `${PAGE}archive/${index + 1}`, base_finding_id: `c0000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
  })),
];

/** The baseline-only findings of the older run, for audit_finding on runs.older (detail panels). */
const baseFinding = (id: string, rule_id: string, title: string, overrides: Partial<AuditFindingDetail> = {}): AuditFindingDetail => ({
  id, rule_id, rule_version: 1, category: 'metadata', severity: 'medium', title, description: `${title} (baseline).`,
  recommendation: 'Follow the rule recommendation.', attribution: 'website', origin: 'page_rule', scope: 'page', evidence_level: 'observed',
  page: { id: OLDER_PAGE, url: PAGE, http_status: 200, fetch_status: 'fetched' }, affected_pages: 0, detected_at: '2026-11-20T10:00:07Z',
  evidence: {}, ...overrides,
});
const BASE_FINDINGS: AuditFindingDetail[] = [
  baseFinding(BASE.title, 'metadata.title.missing', 'Page title is missing', { severity: 'high' }),
  baseFinding(BASE.headings, 'headings.level_skipped', 'Heading levels are skipped', { category: 'headings', severity: 'low' }),
  baseFinding(BASE.long, 'metadata.title.long', 'Page title is too long', { evidence: { length: 92 } }),
  baseFinding(BASE.notFound, 'availability.not_found', 'Page not found', { category: 'availability', severity: 'high', evidence: { http_status: 404 },
    page: { id: OLDER_PAGE, url: PAGE, http_status: 404, fetch_status: 'fetched' } }),
  baseFinding(BASE.thin, 'content.thin', 'Little text content', { category: 'content', severity: 'low', evidence: { word_count: 40 } }),
];

/** audit_finding for a baseline-only finding of the comparison (older run), or undefined. */
export function compareBaseFinding(fn: string, args: Args): unknown {
  if (fn !== 'audit_finding' || args.p_run_id !== OLDER_RUN) return undefined;
  const found = BASE_FINDINGS.find((finding) => finding.id === args.p_finding_id);
  return found ? { status: 'ok', snapshot: 'final', finding: found } : undefined;
}

const CLASS_ORDER = ['new', 'not_comparable_new', 'persistent', 'rule_changed', 'resolved', 'superseded', 'not_reassessed'];
const SEVERITY_ORDER = ['critical', 'high', 'medium', 'low'];
const isWebsite = (row: ComparisonItem) => row.base_attribution === 'website' || row.attribution === 'website';
const isLimitation = (row: ComparisonItem) => (row.base_attribution ?? 'website') !== 'website' || (row.attribution ?? 'website') !== 'website';
const tally = (rows: ComparisonItem[]) => rows.reduce<Record<string, number>>((acc, row) => ({ ...acc, [row.class]: (acc[row.class] ?? 0) + 1 }), {});
const list = (value: unknown) => (Array.isArray(value) ? value.map(String) : null);

function sorted(rows: ComparisonItem[], sort: unknown): ComparisonItem[] {
  const keys = (row: ComparisonItem) => {
    const cls = CLASS_ORDER.indexOf(row.class);
    const severity = SEVERITY_ORDER.indexOf(row.severity);
    return sort === 'title' ? [0, 0] : sort === 'severity' ? [severity, cls] : [cls, severity];
  };
  return [...rows].sort((a, b) => {
    const [a1, a2] = keys(a);
    const [b1, b2] = keys(b);
    return a1 - b1 || a2 - b2 || a.title.localeCompare(b.title, 'en') || a.fingerprint.localeCompare(b.fingerprint);
  });
}

/** audit_compare for the fixture pair; incompatible when the baseline is not older, not_found for unknown runs. */
export function compareRpc(args: Args): unknown {
  const pair = [args.p_base_run_id, args.p_run_id];
  if (pair[0] === CURRENT_RUN && pair[1] === BASE_RUN) return { status: 'incompatible', reason: 'base_not_older' };
  if (pair[0] !== BASE_RUN || pair[1] !== CURRENT_RUN) return { status: 'not_found' };
  const filters = (args.p_filters ?? {}) as Record<string, unknown>;
  const [classes, severities, categories, fingerprints] = ['class', 'severity', 'category', 'fingerprint'].map((key) => list(filters[key]));
  const q = typeof filters.q === 'string' ? filters.q.trim().toLowerCase() : '';
  const bySource = (row: ComparisonItem) => !filters.source || (filters.source === 'website' ? isWebsite(row) : isLimitation(row));
  const byOther = (row: ComparisonItem) => (!q || `${row.title} ${row.rule_id} ${row.page_url ?? ''}`.toLowerCase().includes(q))
    && (!severities || severities.includes(row.severity)) && (!categories || categories.includes(row.category))
    && (!fingerprints || fingerprints.includes(row.fingerprint));
  const byClass = (row: ComparisonItem) => !classes || classes.includes(row.class);
  const rows = sorted(COMPARISON_ITEMS.filter((row) => bySource(row) && byOther(row) && byClass(row)), args.p_sort);
  const limit = Number(args.p_limit ?? 25);
  const start = typeof args.p_cursor === 'string' ? rows.findIndex((row) => row.fingerprint === args.p_cursor) + 1 : 0;
  const items = rows.slice(start, start + limit);
  const more = start + limit < rows.length;
  const runFacts = (run: typeof runs.older) => ({ id: run.id, created_at: run.createdAt, partial: false, manifest: 'homepage_v1',
    extractor_version: null, scope: run.scope, engine_version: 'v1' });
  return {
    status: 'ok', sort: args.p_sort ?? 'class', items, total: rows.length, returned: items.length, has_more: more,
    next_cursor: more ? items[items.length - 1].fingerprint : null, limit,
    runs: { base: runFacts(runs.older), compared: { ...runFacts(runs.latest), partial: true } },
    coverage: { base_pages: 1, compared_pages: 1, base_pages_reassessed: 1, extractor_compatible: true, limitations: ['compared_run_partial'] },
    counts: {
      total: rows.length, by_class: tally(COMPARISON_ITEMS), reasons: {}, attribution_changed: 0,
      matched_by_class: tally(COMPARISON_ITEMS.filter((row) => bySource(row) && byOther(row))),
      matched_by_source: {
        website: COMPARISON_ITEMS.filter((row) => isWebsite(row) && byOther(row) && byClass(row)).length,
        limitations: COMPARISON_ITEMS.filter((row) => isLimitation(row) && byOther(row) && byClass(row)).length,
      },
    },
  };
}
