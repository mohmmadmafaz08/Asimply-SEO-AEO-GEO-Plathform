import { z } from 'zod';
import type {
  ApiResult,
  BusinessContext,
  Project,
  VerificationChallenge,
  VerificationMethod,
} from '@/src/lib/types';
import { getDemoMode, loadClientState, updateClientState } from '@/src/lib/app-state';
import { DEMO_PROJECTS } from '@/src/mocks/demoData';
import { getSupabaseClient } from '@/src/lib/supabase/client';
import { isValidWebsiteUrl, normalizeWebsiteUrl } from '@/src/lib/utils';
import { apiErr, ok } from './client';
import { getFunctionErrorMessage } from './functionError';
import {
  mapProject,
  projectColumns,
  projectRowSchema,
  uuidSchema,
  verificationMethodSchema,
} from './workspaceDataSchema';

const businessContextRowSchema = z.object({
  project_id: uuidSchema,
  industry: z.string(),
  target_locations: z.array(z.string()),
  products_services: z.array(z.string()),
  target_audience: z.string(),
  competitor_urls: z.array(z.string()),
});

const businessContextInputSchema = z.object({
  industry: z.string().trim().min(1),
  targetLocations: z.array(z.string().trim().min(1)).min(1),
  productsServices: z.array(z.string().trim().min(1)).min(1),
  targetAudience: z.string().trim().min(1),
  competitorUrls: z.array(z.string().url().refine((value) => {
    const protocol = new URL(value).protocol;
    return protocol === 'http:' || protocol === 'https:';
  })).max(5),
});

const homepageAnalysisSchema = z.object({
  success: z.literal(true),
  projectId: uuidSchema,
  websiteUrl: z.string().url(),
  title: z.string().nullable(),
  metaDescription: z.string().nullable(),
  pageContent: z.string(),
  headings: z.array(z.object({
    level: z.enum(['H1', 'H2', 'H3', 'H4', 'H5', 'H6']),
    text: z.string(),
  })),
  links: z.array(z.string().url()),
  httpStatus: z.number().int().min(100).max(599).nullable(),
}).strict();

export type HomepageAnalysis = z.infer<typeof homepageAnalysisSchema>;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'The Supabase request could not be completed.';
}

export async function getProjects(organizationId?: string): Promise<ApiResult<Project[]>> {
  if (getDemoMode()) {
    const stateProjects = loadClientState().projects;
    const demoProjects = stateProjects.length ? stateProjects : DEMO_PROJECTS;
    const list = organizationId
      ? demoProjects.filter((project) => project.organizationId === organizationId)
      : demoProjects;
    return ok(list);
  }
  if (organizationId && !uuidSchema.safeParse(organizationId).success) {
    return apiErr('INVALID_ORGANIZATION_ID', 'The organization ID is invalid.', false);
  }

  try {
    let query = getSupabaseClient()
      .from('projects')
      .select(projectColumns)
      .order('created_at', { ascending: false });
    if (organizationId) query = query.eq('organization_id', organizationId);

    const { data, error } = await query;
    if (error) return apiErr('PROJECTS_LOAD_FAILED', error.message);
    const parsed = z.array(projectRowSchema).safeParse(data ?? []);
    if (!parsed.success) {
      return apiErr('INVALID_PROJECT_DATA', 'Supabase returned invalid website project data.', false);
    }
    return ok(parsed.data.map(mapProject));
  } catch (error) {
    return apiErr('PROJECTS_LOAD_FAILED', errorMessage(error));
  }
}

export async function createProject(payload: {
  organizationId: string;
  name: string;
  url: string;
  verificationMethod?: VerificationMethod;
}): Promise<ApiResult<Project>> {
  const input = z.object({
    organizationId: z.string().trim().min(1),
    name: z.string().trim().min(2),
    url: z.string().trim().min(1),
    verificationMethod: verificationMethodSchema.optional(),
  }).safeParse(payload);
  if (!input.success || !isValidWebsiteUrl(payload.url)) {
    return apiErr('INVALID_PROJECT', 'Enter a valid website name and URL.', false);
  }

  const normalizedUrl = normalizeWebsiteUrl(input.data.url);
  const domain = new URL(normalizedUrl).hostname;
  const method = input.data.verificationMethod ?? 'dns_txt';
  if (getDemoMode()) {
    const project: Project = {
      id: `proj_${Date.now()}`,
      organizationId: input.data.organizationId,
      name: input.data.name,
      domain,
      normalizedUrl,
      verificationStatus: 'pending',
      verificationMethod: method,
      verificationToken: '',
      verifiedAt: null,
      lastCrawlAt: null,
      pagesAnalysed: null,
      archived: false,
      createdAt: new Date().toISOString(),
    };
    updateClientState((previous) => ({
      ...previous,
      projects: [...previous.projects, project],
      activeProjectId: project.id,
    }));
    return ok(project);
  }

  const organizationId = uuidSchema.safeParse(input.data.organizationId);
  if (!organizationId.success) {
    return apiErr('INVALID_ORGANIZATION_ID', 'The organization ID is invalid.', false);
  }

  try {
    const { data, error } = await getSupabaseClient()
      .from('projects')
      .insert({
        organization_id: organizationId.data,
        name: input.data.name,
        domain,
        normalized_url: normalizedUrl,
        verification_method: method,
      })
      .select(projectColumns)
      .single();
    if (error) return apiErr('PROJECT_CREATE_FAILED', error.message);

    const parsed = projectRowSchema.safeParse(data);
    if (!parsed.success) {
      return apiErr('INVALID_PROJECT_RESPONSE', 'Supabase returned invalid website project data.', false);
    }
    return ok(mapProject(parsed.data));
  } catch (error) {
    return apiErr('PROJECT_CREATE_FAILED', errorMessage(error));
  }
}

export async function getBusinessContext(
  projectId: string
): Promise<ApiResult<BusinessContext | null>> {
  const id = uuidSchema.safeParse(projectId);
  if (!id.success) {
    return apiErr('INVALID_PROJECT_ID', 'The project ID is invalid.', false);
  }
  if (getDemoMode()) {
    return apiErr(
      'BUSINESS_CONTEXT_NOT_CONFIGURED',
      'Business context persistence is unavailable in demo mode.',
      false
    );
  }

  try {
    const { data, error } = await getSupabaseClient()
      .from('business_contexts')
      .select('project_id,industry,target_locations,products_services,target_audience,competitor_urls')
      .eq('project_id', id.data)
      .maybeSingle();
    if (error) return apiErr('BUSINESS_CONTEXT_LOAD_FAILED', error.message);
    if (!data) return ok(null);

    const parsed = businessContextRowSchema.safeParse(data);
    if (!parsed.success) {
      return apiErr(
        'INVALID_BUSINESS_CONTEXT',
        'Supabase returned invalid business context data.',
        false
      );
    }
    return ok({
      industry: parsed.data.industry,
      targetLocations: parsed.data.target_locations,
      productsServices: parsed.data.products_services,
      targetAudience: parsed.data.target_audience,
      competitorUrls: parsed.data.competitor_urls,
    });
  } catch (error) {
    return apiErr('BUSINESS_CONTEXT_LOAD_FAILED', errorMessage(error));
  }
}

export async function updateBusinessContext(
  projectId: string,
  context: BusinessContext
): Promise<ApiResult<BusinessContext>> {
  const input = businessContextInputSchema.safeParse(context);
  if (!input.success) {
    return apiErr('INVALID_BUSINESS_CONTEXT', 'The project or business context is invalid.', false);
  }
  if (getDemoMode()) {
    return apiErr(
      'BUSINESS_CONTEXT_NOT_CONFIGURED',
      'Business context persistence is unavailable in demo mode.',
      false
    );
  }

  const id = uuidSchema.safeParse(projectId);
  if (!id.success) {
    return apiErr('INVALID_BUSINESS_CONTEXT', 'The project or business context is invalid.', false);
  }

  try {
    const { data, error } = await getSupabaseClient()
      .from('business_contexts')
      .upsert({
        project_id: id.data,
        industry: input.data.industry,
        target_locations: input.data.targetLocations,
        products_services: input.data.productsServices,
        target_audience: input.data.targetAudience,
        competitor_urls: input.data.competitorUrls,
      }, { onConflict: 'project_id' })
      .select('project_id,industry,target_locations,products_services,target_audience,competitor_urls')
      .single();
    if (error) return apiErr('BUSINESS_CONTEXT_SAVE_FAILED', error.message);

    const parsed = businessContextRowSchema.safeParse(data);
    if (!parsed.success) {
      return apiErr(
        'INVALID_BUSINESS_CONTEXT',
        'Supabase returned invalid business context data.',
        false
      );
    }
    return ok({
      industry: parsed.data.industry,
      targetLocations: parsed.data.target_locations,
      productsServices: parsed.data.products_services,
      targetAudience: parsed.data.target_audience,
      competitorUrls: parsed.data.competitor_urls,
    });
  } catch (error) {
    return apiErr('BUSINESS_CONTEXT_SAVE_FAILED', errorMessage(error));
  }
}

export async function startAnalysis(projectId: string): Promise<ApiResult<HomepageAnalysis>> {
  const id = uuidSchema.safeParse(projectId);
  if (!id.success) {
    return apiErr('INVALID_PROJECT_ID', 'The project ID is invalid.', false);
  }
  if (getDemoMode()) {
    return apiErr(
      'ANALYSIS_NOT_CONFIGURED',
      'Live homepage analysis is unavailable in demo mode.',
      false
    );
  }

  try {
    const { data, error } = await getSupabaseClient().functions.invoke('start-analysis', {
      body: { projectId: id.data },
    });
    if (error) return apiErr('START_ANALYSIS_FAILED', await getFunctionErrorMessage(error));

    const parsed = homepageAnalysisSchema.safeParse(data);
    if (!parsed.success || parsed.data.projectId !== id.data) {
      return apiErr(
        'INVALID_START_ANALYSIS_RESPONSE',
        'The homepage analysis service returned an invalid response.',
        false
      );
    }
    return ok(parsed.data);
  } catch (error) {
    return apiErr('START_ANALYSIS_FAILED', errorMessage(error));
  }
}

export async function verifyProjectOwnership(
  projectId: string,
  _method?: VerificationMethod
): Promise<ApiResult<Project>> {
  if (!uuidSchema.safeParse(projectId).success) {
    return apiErr('INVALID_VERIFICATION_REQUEST', 'The project or verification method is invalid.', false);
  }
  if (getDemoMode()) {
    return apiErr(
      'DEMO_VERIFICATION_DISABLED',
      'Demo mode does not perform live website ownership verification.',
      false
    );
  }

  try {
    const { data, error } = await getSupabaseClient().functions.invoke('verify-site', {
      body: { projectId },
    });
    if (error) {
      return apiErr('VERIFICATION_CHECK_FAILED', await getFunctionErrorMessage(error));
    }
    const verified = z.object({
      verified: z.literal(true),
      status: z.literal('verified'),
      projectId: z.literal(projectId),
    }).safeParse(data);
    if (!verified.success) {
      return apiErr(
        'VERIFICATION_NOT_FOUND',
        typeof data?.error === 'string' ? data.error : 'Website ownership could not be verified.',
      );
    }

    const { data: projectRow, error: projectError } = await getSupabaseClient()
      .from('projects')
      .select(projectColumns)
      .eq('id', projectId)
      .maybeSingle();
    if (projectError || !projectRow) {
      return apiErr('VERIFICATION_STATUS_LOAD_FAILED', 'Verification succeeded but project status could not be loaded.');
    }
    const parsed = projectRowSchema.safeParse(projectRow);
    if (!parsed.success) {
      return apiErr('INVALID_PROJECT_RESPONSE', 'Supabase returned invalid website project data.', false);
    }
    return ok(mapProject(parsed.data));
  } catch (error) {
    return apiErr('VERIFICATION_CHECK_FAILED', errorMessage(error));
  }
}

export async function createVerificationChallenge(
  projectId: string,
  method: VerificationMethod
): Promise<ApiResult<VerificationChallenge>> {
  const input = z.object({
    projectId: uuidSchema,
    method: verificationMethodSchema,
  }).safeParse({ projectId, method });
  if (!input.success) {
    return apiErr('INVALID_VERIFICATION_REQUEST', 'The project or verification method is invalid.', false);
  }
  if (getDemoMode()) {
    return apiErr(
      'DEMO_VERIFICATION_DISABLED',
      'Demo mode does not generate live verification challenges.',
      false
    );
  }

  try {
    const { data, error } = await getSupabaseClient().functions.invoke('create-verification', {
      body: input.data,
    });
    if (error) {
      return apiErr('VERIFICATION_CREATE_FAILED', await getFunctionErrorMessage(error));
    }
    const challenge = z.object({
      id: z.string().uuid(),
      projectId: z.string().uuid(),
      method: verificationMethodSchema,
      token: z.string().min(32),
      status: z.enum(['pending', 'failed', 'verified']),
      attempts: z.number().int().nonnegative(),
      expiresAt: z.string(),
      createdAt: z.string(),
    }).safeParse(data?.challenge);
    if (!challenge.success) {
      return apiErr('INVALID_VERIFICATION_RESPONSE', 'The verification service returned an invalid challenge.', false);
    }
    return ok(challenge.data);
  } catch (error) {
    return apiErr('VERIFICATION_CREATE_FAILED', errorMessage(error));
  }
}

export async function getVerificationChallenge(
  projectId: string
): Promise<ApiResult<VerificationChallenge | null>> {
  if (!uuidSchema.safeParse(projectId).success) {
    return apiErr('INVALID_PROJECT_ID', 'The project ID is invalid.', false);
  }
  if (getDemoMode()) return ok(null);

  try {
    const { data, error } = await getSupabaseClient()
      .from('site_verifications')
      .select('id,project_id,method,status,attempts,last_error,last_checked_at,expires_at,created_at')
      .eq('project_id', projectId)
      .in('status', ['pending', 'failed'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) return apiErr('VERIFICATION_LOAD_FAILED', error.message);
    if (!data) return ok(null);
    const parsed = z.object({
      id: z.string().uuid(),
      project_id: z.string().uuid(),
      method: verificationMethodSchema,
      status: z.enum(['pending', 'failed', 'verified']),
      attempts: z.number().int().nonnegative(),
      expires_at: z.string(),
      created_at: z.string(),
    }).safeParse(data);
    if (!parsed.success) {
      return apiErr('INVALID_VERIFICATION_DATA', 'Supabase returned invalid verification data.', false);
    }
    return ok({
      id: parsed.data.id,
      projectId: parsed.data.project_id,
      method: parsed.data.method,
      token: '',
      status: parsed.data.status,
      attempts: parsed.data.attempts,
      expiresAt: parsed.data.expires_at,
      createdAt: parsed.data.created_at,
    });
  } catch (error) {
    return apiErr('VERIFICATION_LOAD_FAILED', errorMessage(error));
  }
}

export async function toggleArchiveProject(
  projectId: string,
  archived: boolean
): Promise<ApiResult<{ archived: boolean }>> {
  const input = z.object({
    projectId: z.string().trim().min(1),
    archived: z.boolean(),
  }).safeParse({ projectId, archived });
  if (!input.success) {
    return apiErr('INVALID_ARCHIVE_REQUEST', 'The project or archive state is invalid.', false);
  }
  if (getDemoMode()) {
    updateClientState((previous) => ({
      ...previous,
      projects: previous.projects.map((project) =>
        project.id === input.data.projectId
          ? { ...project, archived: input.data.archived }
          : project
      ),
    }));
    return ok({ archived: input.data.archived });
  }

  const id = uuidSchema.safeParse(input.data.projectId);
  if (!id.success) return apiErr('INVALID_PROJECT_ID', 'The project ID is invalid.', false);

  try {
    const { data, error } = await getSupabaseClient()
      .from('projects')
      .update({ archived: input.data.archived })
      .eq('id', id.data)
      .select('id')
      .maybeSingle();
    if (error) return apiErr('PROJECT_ARCHIVE_FAILED', error.message);
    if (!data) return apiErr('NOT_FOUND', 'Website project not found or access was denied.', false);
    return ok({ archived: input.data.archived });
  } catch (error) {
    return apiErr('PROJECT_ARCHIVE_FAILED', errorMessage(error));
  }
}
