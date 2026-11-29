import { z } from 'npm:zod@4.6.7';
import { verifyClerkRequest } from '../_shared/clerk.ts';
import { FirecrawlApiError } from '../_shared/firecrawl-errors.ts';
import { FirecrawlClient } from '../_shared/firecrawl.ts';
import { normalizeWebsiteDomain } from '../_shared/domains.ts';
import { getServiceSupabase } from '../_shared/supabase.ts';
import {
  PublicWebsiteUrlError,
  validatePublicWebsiteUrl,
} from '../_shared/public-website-url.ts';
import {
  authorizeStartAnalysis,
  buildVerifiedHomepageUrl,
  type StartAnalysisMembership,
  type StartAnalysisProject,
} from '../_shared/start-analysis.ts';
import { extractMarkdownHeadings, normalizePageLinks } from '../_shared/website-analysis.ts';

const MAX_REQUEST_BYTES = 4_096;
const corsHeaders = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type, x-supabase-api-version',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-max-age': '86400',
  vary: 'Origin, Access-Control-Request-Headers',
};

const requestSchema = z.object({
  projectId: z.string().uuid(),
}).strict();

const projectSchema = z.object({
  id: z.string().uuid(),
  organization_id: z.string().uuid(),
  domain: z.string().min(1),
  normalized_url: z.string().url(),
  verification_status: z.string(),
  verified_at: z.string().nullable(),
  archived: z.boolean(),
});

const membershipSchema = z.object({
  role: z.enum(['owner', 'admin', 'editor', 'viewer']),
});

function failure(status: number, code: string, message: string, retryAfter?: string) {
  const headers = new Headers(corsHeaders);
  if (retryAfter && /^\d{1,6}$/.test(retryAfter.trim())) {
    headers.set('retry-after', retryAfter.trim());
  }
  return Response.json({
    success: false,
    error: { code, message },
  }, { status, headers });
}

async function parseRequestBody(request: Request): Promise<
  | { success: true; projectId: string }
  | { success: false; response: Response }
> {
  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
    return {
      success: false,
      response: failure(413, 'REQUEST_TOO_LARGE', 'The request body is too large.'),
    };
  }

  const rawBody = await request.text();
  if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
    return {
      success: false,
      response: failure(413, 'REQUEST_TOO_LARGE', 'The request body is too large.'),
    };
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return {
      success: false,
      response: failure(400, 'INVALID_REQUEST', 'The request body must be valid JSON.'),
    };
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return {
      success: false,
      response: failure(400, 'INVALID_REQUEST', 'Provide a valid project ID.'),
    };
  }
  return { success: true, projectId: parsed.data.projectId };
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (request.method !== 'POST') {
    return failure(405, 'METHOD_NOT_ALLOWED', 'Only POST requests are supported.');
  }

  try {
    let subject: string;
    try {
      ({ subject } = await verifyClerkRequest(request));
    } catch (error) {
      const configurationError =
        error instanceof Error && error.message === 'Clerk verification is not configured';
      return failure(
        configurationError ? 503 : 401,
        configurationError ? 'CLERK_NOT_CONFIGURED' : 'UNAUTHENTICATED',
        configurationError
          ? 'Clerk authentication is not configured for this function.'
          : 'A valid Clerk bearer token is required.',
      );
    }

    let parsedBody: Awaited<ReturnType<typeof parseRequestBody>>;
    try {
      parsedBody = await parseRequestBody(request);
    } catch {
      return failure(400, 'INVALID_REQUEST', 'The request body could not be read.');
    }
    if (!parsedBody.success) return parsedBody.response;

    const supabase = getServiceSupabase();
    const { data: projectData, error: projectError } = await supabase
      .from('projects')
      .select('id,organization_id,domain,normalized_url,verification_status,verified_at,archived')
      .eq('id', parsedBody.projectId)
      .maybeSingle();
    if (projectError) {
      return failure(503, 'PROJECT_LOOKUP_FAILED', 'Could not load the website project.');
    }

    const parsedProject = projectData === null ? null : projectSchema.safeParse(projectData);
    if (parsedProject && !parsedProject.success) {
      return failure(500, 'INVALID_PROJECT_DATA', 'The stored website project is invalid.');
    }
    const project = parsedProject?.success ? parsedProject.data : null;

    let membership: StartAnalysisMembership | null = null;
    if (project) {
      const { data: membershipData, error: membershipError } = await supabase
        .from('organization_members')
        .select('role')
        .eq('organization_id', project.organization_id)
        .eq('user_id', subject)
        .maybeSingle();
      if (membershipError) {
        return failure(503, 'MEMBERSHIP_LOOKUP_FAILED', 'Could not validate project membership.');
      }
      if (membershipData) {
        const parsedMembership = membershipSchema.safeParse(membershipData);
        if (!parsedMembership.success) {
          return failure(500, 'INVALID_MEMBERSHIP_DATA', 'The stored project membership is invalid.');
        }
        membership = parsedMembership.data;
      }
    }

    const projectAccess: StartAnalysisProject | null = project
      ? {
        domain: project.domain,
        normalizedUrl: project.normalized_url,
        verificationStatus: project.verification_status,
        verifiedAt: project.verified_at,
        archived: project.archived,
      }
      : null;
    const access = authorizeStartAnalysis(projectAccess, membership);
    if (!access.allowed) {
      return failure(access.status, access.code, access.message);
    }
    if (!project) {
      return failure(404, 'PROJECT_NOT_FOUND', 'Project not found or access denied.');
    }

    const { data: businessContext, error: contextError } = await supabase
      .from('business_contexts')
      .select('project_id')
      .eq('project_id', project.id)
      .maybeSingle();
    if (contextError) {
      return failure(503, 'BUSINESS_CONTEXT_LOOKUP_FAILED', 'Could not load the saved business context.');
    }
    if (!businessContext) {
      return failure(
        409,
        'BUSINESS_CONTEXT_REQUIRED',
        'Save business context before starting analysis.',
      );
    }

    let homepageUrl: string;
    try {
      homepageUrl = buildVerifiedHomepageUrl(project.normalized_url, project.domain);
      homepageUrl = await validatePublicWebsiteUrl(homepageUrl);
    } catch (error) {
      const isUrlError = error instanceof PublicWebsiteUrlError;
      return failure(
        isUrlError ? 422 : 409,
        isUrlError ? error.code.toUpperCase() : 'PROJECT_URL_INVALID',
        isUrlError
          ? error.message
          : 'The stored project URL does not match the verified website domain.',
      );
    }

    const apiKey = Deno.env.get('FIRECRAWL_API_KEY')?.trim();
    if (!apiKey) {
      return failure(
        503,
        'FIRECRAWL_NOT_CONFIGURED',
        'Firecrawl is not configured for this project.',
      );
    }

    const scraped = await new FirecrawlClient(apiKey).scrape(homepageUrl);
    let websiteUrl = homepageUrl;
    if (scraped.finalUrl) {
      try {
        websiteUrl = await validatePublicWebsiteUrl(scraped.finalUrl);
        if (
          normalizeWebsiteDomain(new URL(websiteUrl).hostname) !==
          normalizeWebsiteDomain(project.domain)
        ) {
          return failure(
            502,
            'FIRECRAWL_UNVERIFIED_REDIRECT',
            'The homepage redirected outside the verified project domain.',
          );
        }
      } catch {
        return failure(
          502,
          'FIRECRAWL_UNSAFE_REDIRECT',
          'Firecrawl reported a final URL that is not publicly accessible.',
        );
      }
    }

    return Response.json({
      success: true,
      projectId: project.id,
      websiteUrl,
      title: scraped.title,
      metaDescription: scraped.metaDescription,
      pageContent: scraped.markdown,
      headings: extractMarkdownHeadings(scraped.markdown).map(({ level, text }) => ({
        level: `H${level}`,
        text,
      })),
      links: normalizePageLinks(scraped.links, websiteUrl),
      httpStatus: scraped.httpStatus,
    }, { headers: corsHeaders });
  } catch (error) {
    if (error instanceof FirecrawlApiError) {
      return failure(error.httpStatus, error.code, error.message, error.retryAfter);
    }
    return failure(500, 'INTERNAL_ERROR', 'The homepage scrape could not be completed.');
  }
});
