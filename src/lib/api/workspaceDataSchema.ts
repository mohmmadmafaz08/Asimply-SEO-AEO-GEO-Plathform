import { z } from 'zod';
import type { Organization, Project, Role } from '@/src/lib/types';

export const companyTypeSchema = z.enum([
  'SMB',
  'Startup/SaaS',
  'Agency',
  'E-commerce',
  'Consultant/Professional services',
  'Local business/Clinic',
  'In-house team',
]);
export const roleSchema = z.enum(['owner', 'admin', 'editor', 'viewer']);
export const planSchema = z.enum(['starter', 'growth', 'professional', 'agency']);
export const verificationMethodSchema = z.enum(['dns_txt', 'html_meta', 'file_upload']);
export const verificationStatusSchema = z.enum(['pending', 'verified', 'failed']);
export const uuidSchema = z.string().uuid();
export const businessContextSchema = z.object({
  industry: z.string(),
  targetLocations: z.array(z.string()),
  productsServices: z.array(z.string()),
  competitorUrls: z.array(z.string()),
  targetAudience: z.string(),
});
export const organizationRowSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  company_type: companyTypeSchema,
  plan_id: planSchema,
  created_at: z.string(),
});
export const membershipRowSchema = z.object({
  organization_id: uuidSchema,
  role: roleSchema,
});
export const projectRowSchema = z.object({
  id: uuidSchema,
  organization_id: uuidSchema,
  name: z.string(),
  domain: z.string(),
  normalized_url: z.string(),
  verification_status: verificationStatusSchema,
  verification_method: verificationMethodSchema,
  verified_at: z.string().nullable(),
  last_crawl_at: z.string().nullable(),
  pages_analysed: z.number().int().nonnegative().nullable(),
  archived: z.boolean(),
  business_context: businessContextSchema.nullable(),
  created_at: z.string(),
});

export const organizationColumns = 'id,name,company_type,plan_id,created_at';
export const projectColumns =
  'id,organization_id,name,domain,normalized_url,verification_status,verification_method,verified_at,last_crawl_at,pages_analysed,archived,business_context,created_at';

export function mapOrganization(row: z.infer<typeof organizationRowSchema>): Organization {
  return {
    id: row.id,
    name: row.name,
    companyType: row.company_type,
    planId: row.plan_id,
    createdAt: row.created_at,
  };
}

export function mapProject(row: z.infer<typeof projectRowSchema>): Project {
  return {
    id: row.id,
    organizationId: row.organization_id,
    name: row.name,
    domain: row.domain,
    normalizedUrl: row.normalized_url,
    verificationStatus: row.verification_status,
    verificationMethod: row.verification_method,
    verificationToken: '',
    verifiedAt: row.verified_at,
    lastCrawlAt: row.last_crawl_at,
    pagesAnalysed: row.pages_analysed,
    archived: row.archived,
    businessContext: row.business_context ?? undefined,
    createdAt: row.created_at,
  };
}

export type OrganizationRole = Exclude<Role, 'platform_admin'>;
