// Controlled synthetic fixtures for automated tests only. They are never written to the
// database and are never imported by application code.
import type { AnalysisRun, AnalysisRunsSummary } from '../../src/lib/api/analysisApi.ts';
import type { AuditFinding, AuditPage, BoundedList } from '../../src/lib/api/auditApi.ts';
import type { WorkspaceContextValue } from '../../src/features/workspace/ProjectWorkspace.tsx';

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
};

export const summaries: Record<'settled' | 'active' | 'failed' | 'empty', AnalysisRunsSummary> = {
  settled: { active: null, latestSucceeded: runs.latest, latestFailed: null },
  active: { active: runs.active, latestSucceeded: runs.latest, latestFailed: null },
  failed: { active: null, latestSucceeded: runs.latest, latestFailed: runs.failed },
  empty: { active: null, latestSucceeded: null, latestFailed: null },
};

function finding(id: string, overrides: Partial<AuditFinding>): AuditFinding {
  return {
    id, runId: LATEST_RUN, pageId: HOME_PAGE, pageUrl: 'https://fixture.example/', ruleId: 'content.thin', ruleVersion: 1,
    category: 'content', severity: 'low', title: 'Little text content', description: 'The main content has about 90 words.',
    recommendation: 'Explain what you offer, who it is for and how to get started in plain text on the page.',
    evidence: { word_count: 90 }, detectedAt: '2026-11-28T09:00:07Z', ...overrides,
  };
}

export const latestFindings: AuditFinding[] = [
  finding('f0000001-0000-4000-8000-000000000001', {
    ruleId: 'availability.http_error', category: 'availability', severity: 'critical', title: 'Page returned HTTP 503',
    description: 'The page responded with an error status, so visitors and crawlers may not see its content.',
    recommendation: 'Make the page return HTTP 200, or redirect it to a working page.', evidence: { http_status: 503 },
  }),
  finding('f0000002-0000-4000-8000-000000000002', {
    ruleId: 'metadata.title.missing', category: 'metadata', severity: 'high', title: 'Page title is missing',
    description: 'No <title> was found.', recommendation: 'Add a unique, descriptive title for this page.', evidence: {},
  }),
  finding('f0000003-0000-4000-8000-000000000003', {
    ruleId: 'metadata.description.missing', category: 'metadata', severity: 'medium', title: 'Meta description is missing',
    description: 'No meta description was found.', recommendation: 'Add a meta description.', evidence: {},
  }),
  finding('f0000004-0000-4000-8000-000000000004', {
    ruleId: 'links.internal.none', category: 'links', severity: 'medium', title: 'No internal links found',
    description: 'The main content does not link to other pages on this website.', recommendation: 'Link to your key pages.', evidence: {},
  }),
  finding('f0000005-0000-4000-8000-000000000005', {
    ruleId: 'headings.level_skipped', category: 'headings', severity: 'low', title: 'Heading levels are skipped',
    description: 'An H1 is followed by an H3.', recommendation: 'Use heading levels in order.',
    evidence: { from_level: 1, to_level: 3, heading: 'Our services' },
  }),
  finding('f0000006-0000-4000-8000-000000000006', {}),
];

export const latestPages: AuditPage[] = [{
  id: HOME_PAGE, runId: LATEST_RUN, url: 'https://fixture.example/', finalUrl: 'https://fixture.example/', httpStatus: 503,
  title: null, metaDescription: null,
  headings: [{ level: 1, text: 'Fixture website' }, { level: 3, text: 'Our services' }, { level: 2, text: 'Contact' }],
  internalLinkCount: 0, externalLinkCount: 3, wordCount: 90, fetchedAt: '2026-11-28T09:00:05Z',
}];

export const olderPages: AuditPage[] = [{
  id: OLDER_PAGE, runId: OLDER_RUN, url: 'https://fixture.example/', finalUrl: 'https://fixture.example/', httpStatus: 200,
  title: 'Fixture website — Studio', metaDescription: 'A fixture page used only by automated tests to check layouts.',
  headings: [{ level: 1, text: 'Fixture website' }, { level: 2, text: 'Services' }],
  internalLinkCount: 4, externalLinkCount: 1, wordCount: 410, fetchedAt: '2026-11-20T10:00:05Z',
}];

export const bounded = <T>(items: T[]): BoundedList<T> => ({ items, total: items.length, truncated: false });

export const historyRuns = [runs.failed, runs.latest, runs.older];
