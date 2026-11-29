import { z } from 'zod';
import type { ApiResult, Organization, Project } from '@/src/lib/types';
import { getSupabaseClient } from '@/src/lib/supabase/client';
import { apiErr, ok } from './client';
import {
  mapOrganization,
  mapProject,
  membershipRowSchema,
  organizationColumns,
  organizationRowSchema,
  projectColumns,
  projectRowSchema,
  type OrganizationRole,
  uuidSchema,
} from './workspaceDataSchema';

export interface WorkspaceSnapshot {
  organizations: Organization[];
  projects: Project[];
  organizationRoles: Record<string, OrganizationRole>;
}

export const emptyWorkspaceSnapshot: WorkspaceSnapshot = {
  organizations: [],
  projects: [],
  organizationRoles: {},
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'The Supabase request could not be completed.';
}

export async function loadCurrentWorkspace(userId: string): Promise<ApiResult<WorkspaceSnapshot>> {
  try {
    const supabase = getSupabaseClient();
    const parsedUserId = z.string().trim().min(1).safeParse(userId);
    if (!parsedUserId.success) {
      return apiErr('INVALID_USER_ID', 'The signed-in account has no user ID.', false);
    }

    const [membershipResult, organizationResult, projectResult, contextResult] = await Promise.all([
      supabase
        .from('organization_members')
        .select('organization_id,role')
        .eq('user_id', parsedUserId.data),
      supabase.from('organizations').select(organizationColumns).order('created_at'),
      supabase.from('projects').select(projectColumns).order('created_at', { ascending: false }),
      supabase.from('business_contexts').select('project_id'),
    ]);

    const queryError = membershipResult.error ?? organizationResult.error ??
      projectResult.error ?? contextResult.error;
    if (queryError) return apiErr('WORKSPACE_LOAD_FAILED', queryError.message);

    const memberships = z.array(membershipRowSchema).safeParse(membershipResult.data ?? []);
    const organizations = z.array(organizationRowSchema).safeParse(organizationResult.data ?? []);
    const projects = z.array(projectRowSchema).safeParse(projectResult.data ?? []);
    const contexts = z.array(z.object({ project_id: uuidSchema })).safeParse(contextResult.data ?? []);
    if (!memberships.success || !organizations.success || !projects.success || !contexts.success) {
      return apiErr(
        'INVALID_WORKSPACE_DATA',
        'Supabase returned workspace data that does not match the application schema.',
        false
      );
    }

    const organizationRoles = Object.fromEntries(
      memberships.data.map((membership) => [
        membership.organization_id,
        membership.role,
      ])
    );
    const projectsWithContext = new Set(contexts.data.map((row) => row.project_id));
    return ok({
      organizations: organizations.data.map(mapOrganization),
      projects: projects.data.map((row) => mapProject(row, projectsWithContext.has(row.id))),
      organizationRoles,
    });
  } catch (error) {
    return apiErr('SUPABASE_CONFIGURATION_ERROR', errorMessage(error), false);
  }
}
