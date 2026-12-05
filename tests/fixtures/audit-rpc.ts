// Test double of the audit RPCs over the synthetic fixtures (tests only, never app code). It answers in
// the server's response format so UI and E2E tests exercise the real API client, schemas and components.
// It is not a second implementation of the contract: the server behaviour (filters, cursors, counts,
// redaction, isolation) is tested against the database by supabase/tests/audit_*_test.sql.
import type { AuditFindingDetail, AuditPageDetail } from '../../src/lib/api/auditSchemas.ts';
import type { LinkTarget } from '../../src/lib/api/auditLinkSchemas.ts';
import { historyRuns, PROJECT_ID, RUN_DATA, runs } from './audit-fixtures.ts';
import { linkTargetCounts, referrersOf } from './audit-link-fixtures.ts';
import { compareBaseFinding, compareRpc } from './audit-compare-fixtures.ts';

type Args = Record<string, unknown>;
type Filters = Record<string, unknown>;
const RANK = { critical: 1, high: 2, medium: 3, low: 4 } as const;
const NOT_FOUND = { status: 'not_found' };

const list = (value: unknown): string[] | null => (Array.isArray(value) ? value.map(String) : null);
const text = (value: string | null | undefined) => (value ?? '').toLowerCase();

function page<T>(rows: T[], args: Args) {
  const limit = Number(args.p_limit ?? 25);
  const offset = typeof args.p_cursor === 'string' ? Number(args.p_cursor.slice(1)) : 0;
  const items = rows.slice(offset, offset + limit);
  const more = offset + limit < rows.length;
  return { status: 'ok', snapshot: 'final', items, total: rows.length, returned: items.length, has_more: more, next_cursor: more ? `o${offset + limit}` : null, limit };
}

function listItem({ evidence: _evidence, ...item }: AuditFindingDetail) {
  return item;
}

type Dimension = 'severity' | 'category' | 'attribution' | 'rule' | 'origin' | 'evidence';
const FIELD: Record<Dimension, (finding: AuditFindingDetail) => string> = {
  severity: (f) => f.severity, category: (f) => f.category, attribution: (f) => f.attribution, rule: (f) => f.rule_id,
  origin: (f) => f.origin, evidence: (f) => f.evidence_level,
};
const DIMENSIONS = Object.keys(FIELD) as Dimension[];

/** Every filter, except one dimension when counting that dimension's facet (disjunctive, as on the server). */
function matchingFindings(findings: AuditFindingDetail[], filters: Filters, except?: Dimension): AuditFindingDetail[] {
  const q = text(filters.q as string | undefined).trim();
  const selected = (dimension: Dimension) => (dimension === 'origin' && typeof filters.origin === 'string' ? [filters.origin] : list(filters[dimension]));
  return findings.filter((finding) =>
    DIMENSIONS.every((dimension) => dimension === except || !selected(dimension) || selected(dimension)?.includes(FIELD[dimension](finding)))
    && (!filters.page_id || finding.page?.id === filters.page_id)
    && (!filters.affects_page_id || false)
    && (!q || text(finding.title).includes(q) || text(finding.rule_id).includes(q) || text(finding.page?.url).includes(q)));
}

function sortFindings(findings: AuditFindingDetail[], sort: unknown): AuditFindingDetail[] {
  return [...findings].sort((a, b) => {
    const rank = RANK[a.severity] - RANK[b.severity];
    const title = a.title.localeCompare(b.title, 'en');
    return (sort === 'title' ? title || rank : rank || title) || a.id.localeCompare(b.id);
  });
}

function pageItem(detail: AuditPageDetail, findings: AuditFindingDetail[]) {
  return {
    id: detail.id, url: detail.url, final_url: detail.final_url, http_status: detail.http_status, fetch_status: detail.fetch_status,
    title: detail.title, indexability: detail.indexability ?? 'not_collected', indexability_reasons: detail.indexability_reasons,
    word_count: detail.word_count, depth: detail.depth,
    in_sitemap: detail.in_sitemap, internal_link_count: detail.internal_link_count, external_link_count: detail.external_link_count,
    fetched_at: detail.fetched_at, findings: findings.filter((f) => f.page?.id === detail.id && f.attribution === 'website').length,
    site_findings: detail.site_findings,
  };
}

const statusClass = (p: AuditPageDetail) =>
  (p.fetch_status === 'failed' ? 'failed' : p.http_status === null ? 'unknown' : `${Math.floor(p.http_status / 100)}xx`);

/** The site run's summary: only the link-check fields the dashboard reads are meaningful here. */
function siteSummary(pages: AuditPageDetail[], findings: AuditFindingDetail[], links: LinkTarget[]) {
  const broken = links.filter((item) => item.outcome === 'confirmed_broken');
  return {
    pages_fetched: pages.length, pages_failed: 0, pages_skipped: 0, page_findings: 0, pages_failed_by_attribution: {},
    site_findings_stored: findings.length, site_findings_omitted: 0, site_findings_detected: findings.length, limitations_total: 0,
    site_rule_coverage: {}, crawl_limitations: { partial: false, skipped_by_reason: {} },
    link_targets_eligible: links.length, link_targets_planned: links.length, broken_links: broken.length,
    broken_link_source_pages: Math.max(0, ...broken.map((item) => item.referring_pages)), redirected_links: 1, duplicate_groups: 0,
  };
}

function overview(runId: string, findings: AuditFindingDetail[], pages: AuditPageDetail[], links: LinkTarget[] = []) {
  const website = findings.filter((finding) => finding.attribution === 'website');
  const tally = (values: string[]) => values.reduce<Record<string, number>>((acc, key) => ({ ...acc, [key]: (acc[key] ?? 0) + 1 }), {});
  const run = Object.values(runs).find((item) => item.id === runId);
  const site = run?.scope === 'site';
  return {
    status: 'ok', snapshot: 'final',
    run: {
      id: runId, scope: site ? 'site' : 'homepage', status: 'succeeded', stage: 'completed', partial: false, pages_total: pages.length, error_code: null,
      created_at: run?.createdAt ?? '2026-11-20T10:00:00Z', started_at: run?.startedAt ?? null, finished_at: run?.finishedAt ?? null,
      engine_version: 'v1', rule_manifest_source: site ? 'site_v1' : 'homepage_v1', robots_status: site ? 'found' : null,
      sitemap_urls_found: site ? pages.length : null, sitemap_truncated: false,
    },
    counts: {
      findings_total: findings.length, website_findings: website.length, limitations: findings.length - website.length,
      page_findings: findings.filter((f) => f.origin === 'page_rule').length, site_findings: findings.filter((f) => f.origin === 'site_rule').length,
      by_severity: tally(website.map((f) => f.severity)), by_category: tally(website.map((f) => f.category)),
      by_attribution: tally(findings.map((f) => f.attribution)),
    },
    pages: {
      total: pages.length, fetched: pages.filter((p) => p.fetch_status === 'fetched').length,
      failed: pages.filter((p) => p.fetch_status === 'failed').length, by_status_class: tally(pages.map(statusClass)),
      by_indexability: tally(pages.map((p) => p.indexability ?? 'not_collected')),
      // As audit_internal.reason_key: every http_status_* reason is grouped.
      by_indexability_reason: tally(pages.flatMap((p) => p.indexability_reasons ?? []).map((r) => (r.startsWith('http_status_') ? 'non_2xx_status' : r))),
      by_canonical_kind: tally(pages.map((p) => p.canonical_kind ?? 'not_collected')), in_sitemap: pages.filter((p) => p.in_sitemap).length,
    },
    link_targets: linkTargetCounts(links),
    summary: site ? siteSummary(pages, findings, links) : null,
  };
}

/** audit_link_targets / audit_link_target / audit_link_referrers over the run's fixture targets. */
function linkRpc(fn: string, args: Args, links: LinkTarget[]): unknown {
  const filters = (args.p_filters ?? {}) as Filters;
  const found = links.find((item) => item.id === args.p_check_id);
  if (fn === 'audit_link_target') return found ? { status: 'ok', snapshot: 'final', target: found } : NOT_FOUND;
  if (fn === 'audit_link_referrers') return found ? page(referrersOf(found.id), args) : NOT_FOUND;
  const q = text(filters.q as string | undefined).trim();
  const outcomes = list(filters.outcome);
  const rows = links.filter((item) => (!q || text(item.url).includes(q)) && (!outcomes || outcomes.includes(item.outcome ?? 'open')));
  const key = (item: LinkTarget) => (args.p_sort === 'outcome' ? item.outcome ?? 'zzz_open' : '');
  return page([...rows].sort((a, b) => key(a).localeCompare(key(b)) || a.url.localeCompare(b.url) || a.id - b.id), args);
}

/** The response body the database would return for this RPC, or not_found for other projects and runs. */
export function fixtureRpc(fn: string, args: Args, projectId: string = PROJECT_ID): unknown {
  if (args.p_project_id !== projectId) return NOT_FOUND;
  if (fn === 'audit_history') return page(historyRuns, args);
  if (fn === 'audit_compare') return compareRpc(args);
  const baseFinding = compareBaseFinding(fn, args);
  if (baseFinding) return baseFinding;
  const data = RUN_DATA[String(args.p_run_id)];
  if (!data) return NOT_FOUND;
  const filters = (args.p_filters ?? {}) as Filters;
  switch (fn) {
    case 'audit_run_overview':
      return overview(String(args.p_run_id), data.findings, data.pages, data.links);
    case 'audit_link_targets':
    case 'audit_link_target':
    case 'audit_link_referrers':
      return linkRpc(fn, args, data.links ?? []);
    case 'audit_finding_facets': {
      const tally = (dimension: Dimension) => matchingFindings(data.findings, filters, dimension)
        .reduce<Record<string, number>>((acc, finding) => ({ ...acc, [FIELD[dimension](finding)]: (acc[FIELD[dimension](finding)] ?? 0) + 1 }), {});
      return {
        status: 'ok', snapshot: 'final', total: matchingFindings(data.findings, filters).length, by_severity: tally('severity'), by_category: tally('category'),
        by_attribution: tally('attribution'), by_origin: tally('origin'), by_rule: tally('rule'), by_evidence_level: tally('evidence'),
      };
    }
    case 'audit_findings':
      return page(sortFindings(matchingFindings(data.findings, filters), args.p_sort).map(listItem), args);
    case 'audit_finding': {
      const found = data.findings.find((item) => item.id === args.p_finding_id);
      return found ? { status: 'ok', snapshot: 'final', finding: found } : NOT_FOUND;
    }
    case 'audit_finding_pages':
      return page([], args);
    case 'audit_pages': {
      const q = text(filters.q as string | undefined).trim();
      const statuses = list(filters.status_class);
      const states = list(filters.indexability);
      const rows = data.pages.map((detail) => ({ row: pageItem(detail, data.findings), status: statusClass(detail) }))
        .filter(({ row, status }) => (!q || text(row.url).includes(q) || text(row.title).includes(q))
          && (!filters.has_findings || row.findings + row.site_findings > 0)
          && (!statuses || statuses.includes(status)) && (!states || states.includes(row.indexability))
          && (typeof filters.in_sitemap !== 'boolean' || row.in_sitemap === filters.in_sitemap))
        .map(({ row }) => row);
      const by = String(args.p_sort ?? 'url');
      const sorted = [...rows].sort((a, b) => (by === 'words' ? b.word_count - a.word_count : by === 'findings' ? b.findings - a.findings
        : by === 'http_status' ? (a.http_status ?? 999) - (b.http_status ?? 999) : 0) || a.url.localeCompare(b.url));
      return page(sorted, args);
    }
    case 'audit_page': {
      const found = data.pages.find((item) => item.id === args.p_page_id);
      return found ? { status: 'ok', snapshot: 'final', page: found } : NOT_FOUND;
    }
    case 'audit_page_inlinks':
      return data.pages.some((item) => item.id === args.p_page_id) ? page([], args) : NOT_FOUND;
    default:
      return NOT_FOUND;
  }
}
