import { z } from 'zod';
import type { ApiResult, CompanyType, Organization } from '@/src/lib/types';
import { getDemoMode, loadClientState, updateClientState } from '@/src/lib/app-state';
import { DEMO_ORGS } from '@/src/mocks/demoData';
import { getSupabaseClient } from '@/src/lib/supabase/client';
import { apiErr, ok } from './client';
import {
  companyTypeSchema,
  mapOrganization,
  organizationColumns,
  organizationRowSchema,
  uuidSchema,
} from './workspaceDataSchema';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'The Supabase request could not be completed.';
}

export async function createOrganization(payload: {
  name: string;
  companyType: CompanyType;
}): Promise<ApiResult<Organization>> {
  const input = z.object({
    name: z.string().trim().min(2),
    companyType: companyTypeSchema,
  }).safeParse(payload);
  if (!input.success) {
    return apiErr('INVALID_ORGANIZATION', 'Enter a valid organization name and company type.', false);
  }

  if (getDemoMode()) {
    const state = loadClientState();
    const organization: Organization = {
      id: `org_${Date.now()}`,
      name: input.data.name,
      companyType: input.data.companyType,
      createdAt: new Date().toISOString(),
      planId: 'starter',
    };
    updateClientState((previous) => ({
      ...previous,
      organizations: [...previous.organizations, organization],
      activeOrgId: organization.id,
      customTeamMembers: state.user
        ? [
            ...previous.customTeamMembers,
            {
              id: `tm_${Date.now()}`,
              organizationId: organization.id,
              name: state.user.fullName,
              email: state.user.email,
              role: 'owner',
              joinedAt: new Date().toISOString(),
              lastActiveAt: new Date().toISOString(),
            },
          ]
        : previous.customTeamMembers,
    }));
    return ok(organization);
  }

  try {
    const supabase = getSupabaseClient();
    const { data: organizationId, error } = await supabase.rpc('create_organization', {
      p_name: input.data.name,
      p_company_type: input.data.companyType,
    });
    if (error) return apiErr('ORGANIZATION_CREATE_FAILED', error.message);

    const validId = uuidSchema.safeParse(organizationId);
    if (!validId.success) {
      return apiErr('INVALID_ORGANIZATION_RESPONSE', 'Supabase returned an invalid organization ID.', false);
    }

    const { data, error: readError } = await supabase
      .from('organizations')
      .select(organizationColumns)
      .eq('id', validId.data)
      .single();
    if (readError) return apiErr('ORGANIZATION_LOAD_FAILED', readError.message);

    const organization = organizationRowSchema.safeParse(data);
    if (!organization.success) {
      return apiErr('INVALID_ORGANIZATION_RESPONSE', 'Supabase returned invalid organization data.', false);
    }
    return ok(mapOrganization(organization.data));
  } catch (error) {
    return apiErr('ORGANIZATION_CREATE_FAILED', errorMessage(error));
  }
}

export async function updateOrganization(
  organizationId: string,
  name: string
): Promise<ApiResult<Organization>> {
  const input = z.object({
    organizationId: z.string().trim().min(1),
    name: z.string().trim().min(2),
  }).safeParse({ organizationId, name });
  if (!input.success) {
    return apiErr('INVALID_ORGANIZATION', 'Enter a valid organization ID and name.', false);
  }

  if (getDemoMode()) {
    const state = loadClientState();
    const existing =
      state.organizations.find((organization) => organization.id === input.data.organizationId) ??
      DEMO_ORGS.find((organization) => organization.id === input.data.organizationId);
    if (!existing) return apiErr('NOT_FOUND', 'Organization not found.', false);
    const updated = { ...existing, name: input.data.name };
    updateClientState((previous) => ({
      ...previous,
      organizations: previous.organizations.map((organization) =>
        organization.id === updated.id ? updated : organization
      ),
    }));
    return ok(updated);
  }

  const id = uuidSchema.safeParse(input.data.organizationId);
  if (!id.success) {
    return apiErr('INVALID_ORGANIZATION_ID', 'The organization ID is invalid.', false);
  }

  try {
    const { data, error } = await getSupabaseClient()
      .from('organizations')
      .update({ name: input.data.name })
      .eq('id', id.data)
      .select(organizationColumns)
      .maybeSingle();
    if (error) return apiErr('ORGANIZATION_UPDATE_FAILED', error.message);
    if (!data) return apiErr('NOT_FOUND', 'Organization not found or access was denied.', false);

    const parsed = organizationRowSchema.safeParse(data);
    if (!parsed.success) {
      return apiErr('INVALID_ORGANIZATION_RESPONSE', 'Supabase returned invalid organization data.', false);
    }
    return ok(mapOrganization(parsed.data));
  } catch (error) {
    return apiErr('ORGANIZATION_UPDATE_FAILED', errorMessage(error));
  }
}
