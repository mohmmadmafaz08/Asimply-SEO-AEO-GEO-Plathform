import { normalizeWebsiteDomain } from './domains.ts';

export interface StartAnalysisProject {
  domain: string;
  normalizedUrl: string;
  verificationStatus: string;
  verifiedAt: string | null;
  archived: boolean;
}

export interface StartAnalysisMembership {
  role: string;
}

export type StartAnalysisAccess =
  | { allowed: true }
  | {
    allowed: false;
    status: number;
    code: string;
    message: string;
  };

export function authorizeStartAnalysis(
  project: StartAnalysisProject | null,
  membership: StartAnalysisMembership | null,
): StartAnalysisAccess {
  if (!project || !membership) {
    return {
      allowed: false,
      status: 404,
      code: 'PROJECT_NOT_FOUND',
      message: 'Project not found or access denied.',
    };
  }
  if (!['owner', 'admin', 'editor'].includes(membership.role)) {
    return {
      allowed: false,
      status: 403,
      code: 'INSUFFICIENT_PROJECT_PERMISSION',
      message: 'An owner, admin, or editor role is required to start analysis.',
    };
  }
  if (project.archived) {
    return {
      allowed: false,
      status: 409,
      code: 'PROJECT_ARCHIVED',
      message: 'Restore this project before starting analysis.',
    };
  }
  if (project.verificationStatus !== 'verified' || !project.verifiedAt) {
    return {
      allowed: false,
      status: 409,
      code: 'WEBSITE_NOT_VERIFIED',
      message: 'Verify website ownership before starting analysis.',
    };
  }
  return { allowed: true };
}

export function buildVerifiedHomepageUrl(normalizedUrl: string, projectDomain: string): string {
  const expectedDomain = normalizeWebsiteDomain(projectDomain);
  const url = new URL(normalizedUrl);
  const actualDomain = normalizeWebsiteDomain(url.hostname);
  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.username ||
    url.password ||
    actualDomain !== expectedDomain
  ) {
    throw new Error('Stored project URL does not match the verified website domain.');
  }
  url.pathname = '/';
  url.search = '';
  url.hash = '';
  return url.toString();
}
