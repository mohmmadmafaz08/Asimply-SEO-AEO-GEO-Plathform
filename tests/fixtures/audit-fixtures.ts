// Controlled synthetic fixtures for automated tests only. They are never written to the
// database and are never imported by application code.
import type { AnalysisRun, AnalysisRunsSummary } from '../../src/lib/api/analysisApi.ts';
import type { AuditFindingDetail, AuditHistoryItem, AuditPageDetail } from '../../src/lib/api/auditSchemas.ts';
import type { LinkTarget } from '../../src/lib/api/auditLinkSchemas.ts';
import type { WorkspaceContextValue } from '../../src/features/workspace/ProjectWorkspace.tsx';
import { SITE_PAGE, SITE_RUN, siteLinkTargets } from './audit-link-fixtures.ts';

export { SITE_PAGE, SITE_RUN };

export const PROJECT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const LATEST_RUN = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const OLDER_RUN = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
export const FAILED_RUN = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
export const ACTIVE_RUN = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
export const HOME_PAGE = '11111111-1111-4111-8111-111111111111';
export const OLDER_PAGE = '22222222-2222-4222-8222-222222222222';

export const workspace: WorkspaceContextValue = {
  project: {
    id: PROJECT_ID, organizationId: 'org-test', name: 'Fixture website', domain: 'fixture.example',
    normalizedUrl: 'https://fixture.example', verificationStatus: 'verified', verificationMethod: 'html_meta',
    verificationToken: '', verifiedAt: '2026-11-01T00:00:00Z', lastCrawlAt: null, pagesAnalysed: null,
    archived: false, hasBusinessContext: true, createdAt: '2026-11-01T00:00:00Z',
  },
  organization: { id: 'org-test', name: 'Fixture Org', companyType: 'Agency', planId: 'starter', createdAt: '2026-11-01T00:00:00Z' },
  role: 'owner',
};

function run(id: string, overrides: Partial<AnalysisRun>): AnalysisRun {
  return {
    id, scope: 'homepage', pageLimit: 1, status: 'succeeded', stage: 'completed', pagesDone: 1, findingsCount: 0,
    errorCode: null, errorMessage: null, createdAt: '2026-11-20T10:00:00Z', startedAt: '2026-11-20T10:00:02Z',
    finishedAt: '2026-11-20T10:00:09Z', ...overrides,
  };
}

export const runs = {
  latest: run(LATEST_RUN, { findingsCount: 6, createdAt: '2026-11-28T09:00:00Z', startedAt: '2026-11-28T09:00:02Z', finishedAt: '2026-11-28T09:00:08Z' }),
  older: run(OLDER_RUN, { findingsCount: 0 }),
  failed: run(FAILED_RUN, {
    status: 'failed', stage: 'failed', pagesDone: 0, errorCode: 'FIRECRAWL_TIMEOUT',
    errorMessage: 'The Firecrawl scrape request timed out.', createdAt: '2026-11-29T09:00:00Z',
    startedAt: '2026-11-29T09:00:02Z', finishedAt: '2026-11-29T09:00:50Z',
  }),
  active: run(ACTIVE_RUN, { status: 'running', stage: 'analysing', pagesDone: 0, createdAt: '2026-11-29T10:00:00Z', startedAt: '2026-11-29T10:00:02Z', finishedAt: null }),
  /** A full-site run with link checks (audit-link-fixtures.ts); served only by the 'site' E2E scenario. */
  site: run(SITE_RUN, { scope: 'site', pageLimit: 25, pagesDone: 2, findingsCount: 1, createdAt: '2026-11-30T09:00:00Z', startedAt: '2026-11-30T09:00:02Z', finishedAt: '2026-11-30T09:04:00Z' }),
};

export const summaries: Record<'settled' | 'active' | 'failed' | 'empty', AnalysisRunsSummary> = {
  settled: { active: null, latestSucceeded: runs.latest, latestFailed: null },
  active: { active: runs.active, latestSucceeded: runs.latest, latestFailed: null },
  failed: { active: null, latestSucceeded: runs.latest, latestFailed: runs.failed },
  empty: { active: null, latestSucceeded: null, latestFailed: null },
};

function finding(id: string, overrides: Partial<AuditFindingDetail>): AuditFindingDetail {
  return {
    id, rule_id: 'content.thin', rule_version: 1, category: 'content', severity: 'low', title: 'Little text content',
    description: 'The main content has about 90 words.',
    recommendation: 'Explain what you offer, who it is for and how to get started in plain text on the page.',
    attribution: 'website', origin: 'page_rule', scope: 'page', evidence_level: 'advisory',
    page: { id: HOME_PAGE, url: 'https://fixture.example/', http_status: 503, fetch_status: 'fetched' },
    affected_pages: 0, detected_at: '2026-11-28T09:00:07Z', evidence: { word_count: 90 }, ...overrides,
  };
}

export const latestFindings: AuditFindingDetail[] = [
  finding('f0000001-0000-4000-8000-000000000001', {
    rule_id: 'availability.http_error', category: 'availability', severity: 'critical', title: 'Page returned HTTP 503', evidence_level: 'observed',
    description: 'The page responded with an error status, so visitors and crawlers may not see its content.',
    recommendation: 'Make the page return HTTP 200, or redirect it to a working page.', evidence: { http_status: 503 },
  }),
  finding('f0000002-0000-4000-8000-000000000002', {
    rule_id: 'metadata.title.missing', category: 'metadata', severity: 'high', title: 'Page title is missing', evidence_level: 'observed',
    description: 'No <title> was found.', recommendation: 'Add a unique, descriptive title for this page.', evidence: {},
  }),
  finding('f0000003-0000-4000-8000-000000000003', {
    rule_id: 'metadata.description.missing', category: 'metadata', severity: 'medium', title: 'Meta description is missing', evidence_level: 'observed',
    description: 'No meta description was found.', recommendation: 'Add a meta description.', evidence: {},
  }),
  finding('f0000004-0000-4000-8000-000000000004', {
    rule_id: 'links.internal.none', category: 'links', severity: 'medium', title: 'No internal links found', evidence_level: 'observed',
    description: 'The main content does not link to other pages on this website.', recommendation: 'Link to your key pages.', evidence: {},
  }),
  finding('f0000005-0000-4000-8000-000000000005', {
    rule_id: 'headings.level_skipped', category: 'headings', severity: 'low', title: 'Heading levels are skipped', evidence_level: 'observed',
    description: 'An H1 is followed by an H3.', recommendation: 'Use heading levels in order.',
    evidence: { from_level: 1, to_level: 3, heading: 'Our services' },
  }),
  finding('f0000006-0000-4000-8000-000000000006', {}),
];

function page(overrides: Partial<AuditPageDetail> & Pick<AuditPageDetail, 'id'>): AuditPageDetail {
  return {
    url: 'https://fixture.example/', final_url: 'https://fixture.example/', http_status: 200, fetch_status: 'fetched',
    fetch_error_code: null, failure_attribution: null, title: null, meta_description: null, headings: [], internal_link_count: 0,
    external_link_count: 0, word_count: 0, word_count_source: null, canonical_url: null, canonical_kind: null, indexability: null,
    depth: null, inlinks_internal: null, signal_status: null, in_sitemap: false, fetched_at: '2026-11-28T09:00:05Z', findings: 0,
    site_findings: 0, indexability_reasons: null, h1_count: null, lang: null, redirect_chain: null, hreflang: null,
    structured_data_types: null, truncated_fields: [], hreflang_total: null, hreflang_invalid: null,
    structured_data_types_unrecognized: null, ...overrides,
  };
}

export const latestPages: AuditPageDetail[] = [page({
  id: HOME_PAGE, http_status: 503, internal_link_count: 0, external_link_count: 3, word_count: 90, findings: 6,
  headings: [{ level: 1, text: 'Fixture website' }, { level: 3, text: 'Our services' }, { level: 2, text: 'Contact' }],
})];

export const olderPages: AuditPageDetail[] = [page({
  id: OLDER_PAGE, title: 'Fixture website — Studio', meta_description: 'A fixture page used only by automated tests to check layouts.',
  headings: [{ level: 1, text: 'Fixture website' }, { level: 2, text: 'Services' }],
  internal_link_count: 4, external_link_count: 1, word_count: 410, fetched_at: '2026-11-20T10:00:05Z',
})];

function historyItem(source: AnalysisRun): AuditHistoryItem {
  return {
    id: source.id, scope: source.scope, status: source.status, stage: source.stage, error_code: source.errorCode,
    error_message: source.errorMessage, partial: false, pages_done: source.pagesDone, findings_count: source.findingsCount,
    created_at: source.createdAt, started_at: source.startedAt, finished_at: source.finishedAt, summary: null,
  };
}

export const historyRuns: AuditHistoryItem[] = [runs.failed, runs.latest, runs.older].map(historyItem);

const siteFindings: AuditFindingDetail[] = [finding('f0000007-0000-4000-8000-000000000007', {
  rule_id: 'links.internal.broken', category: 'links', severity: 'high', title: 'Internal links to missing pages', evidence_level: 'confirmed',
  origin: 'site_rule', scope: 'site', page: null, affected_pages: 2, description: 'Two internal link targets answered 404 or 410 on two checks.',
  recommendation: 'Update or remove the links.', evidence: { targets: 2 },
})];

const sitePages: AuditPageDetail[] = [
  page({ id: HOME_PAGE, title: 'Fixture website', internal_link_count: 9, indexability: 'indexable', canonical_kind: 'self', in_sitemap: true }),
  page({ id: SITE_PAGE, url: 'https://fixture.example/services', final_url: 'https://fixture.example/services', title: 'Services',
    internal_link_count: 4, indexability: 'non_indexable', indexability_reasons: ['noindex_header', 'canonical_points_elsewhere'],
    canonical_kind: 'other', canonical_url: 'https://fixture.example/', in_sitemap: true }),
];

/** The stored rows of each succeeded fixture run. */
export const RUN_DATA: Record<string, { findings: AuditFindingDetail[]; pages: AuditPageDetail[]; links?: LinkTarget[] }> = {
  [LATEST_RUN]: { findings: latestFindings, pages: latestPages },
  [OLDER_RUN]: { findings: [], pages: olderPages },
  [SITE_RUN]: { findings: siteFindings, pages: sitePages, links: siteLinkTargets },
};
