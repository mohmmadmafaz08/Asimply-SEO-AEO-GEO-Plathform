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

const LOCAL_SUPABASE_HOSTS = new Set(['kong', 'localhost', '127.0.0.1', 'host.docker.internal']);

/**
 * Full-site analysis through start-analysis (M4.9): off by default. It is on only when the operator sets
 * ANALYSIS_SITE_SCOPE=local AND the function talks to a local Supabase stack, so a copied environment
 * variable cannot enable it on a hosted project.
 */
export function siteScopeEnabled(flag: string | undefined, supabaseUrl: string | undefined): boolean {
  if (flag?.trim() !== 'local' || !supabaseUrl) return false;
  try {
    return LOCAL_SUPABASE_HOSTS.has(new URL(supabaseUrl).hostname);
  } catch {
    return false;
  }
}