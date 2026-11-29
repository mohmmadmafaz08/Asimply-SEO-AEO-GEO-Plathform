import { z } from 'zod';
import type { ApiResult } from '@/src/lib/types';
import { getSupabaseClient } from '@/src/lib/supabase/client';
import { verificationMethodLabel } from '@/src/lib/verificationMethods';
import { apiErr, ok } from './client';
import { uuidSchema, verificationMethodSchema } from './workspaceDataSchema';

const AUDIT_LOG_LIMIT = 50;

export const verificationAuditRowSchema = z.object({
  id: z.number().int(),
  project_id: uuidSchema,
  action: z.enum(['verification_created', 'verification_failed', 'verification_succeeded', 'verification_expired']),
  actor_user_id: z.string(),
  details: z.record(z.string(), z.unknown()),
  created_at: z.string(),
});

export type VerificationAuditRow = z.infer<typeof verificationAuditRowSchema>;

export type AuditEntry = {
  id: number;
  title: string;
  detail: string | null;
  actor: 'you' | 'another member';
  createdAt: string;
  tone: 'neutral' | 'success' | 'critical';
};

const ACTION_TITLES: Record<VerificationAuditRow['action'], { title: string; tone: AuditEntry['tone'] }> = {
  verification_created: { title: 'Verification token issued', tone: 'neutral' },
  verification_failed: { title: 'Verification attempt failed', tone: 'critical' },
  verification_succeeded: { title: 'Ownership verified', tone: 'success' },
  verification_expired: { title: 'Verification token expired', tone: 'neutral' },
};

export function toAuditEntry(row: VerificationAuditRow, currentUserId: string | null): AuditEntry {
  const { title, tone } = ACTION_TITLES[row.action];
  const parsedMethod = verificationMethodSchema.safeParse(row.details.method);
  const method = parsedMethod.success ? verificationMethodLabel(parsedMethod.data) : null;
  const error = typeof row.details.error === 'string' ? row.details.error : null;
  return {
    id: row.id,
    title,
    detail: error ?? (method ? `Method: ${method}` : null),
    actor: currentUserId && row.actor_user_id === currentUserId ? 'you' : 'another member',
    createdAt: row.created_at,
    tone,
  };
}

/** Verification events for one project, newest first. RLS limits rows to the user's organizations. */
export async function getVerificationAuditLog(projectId: string): Promise<ApiResult<VerificationAuditRow[]>> {
  const id = uuidSchema.safeParse(projectId);
  if (!id.success) return apiErr('INVALID_PROJECT_ID', 'The project ID is invalid.', false);
  try {
    const { data, error } = await getSupabaseClient()
      .from('verification_audit_log')
      .select('id,project_id,action,actor_user_id,details,created_at')
      .eq('project_id', id.data)
      .order('created_at', { ascending: false })
      .limit(AUDIT_LOG_LIMIT);
    if (error) return apiErr('AUDIT_LOG_LOAD_FAILED', error.message);
    const parsed = z.array(verificationAuditRowSchema).safeParse(data ?? []);
    if (!parsed.success) {
      return apiErr('INVALID_AUDIT_LOG_DATA', 'Supabase returned invalid audit log data.', false);
    }
    return ok(parsed.data);
  } catch (error) {
    return apiErr('AUDIT_LOG_LOAD_FAILED', error instanceof Error ? error.message : 'Could not load the audit log.');
  }
}
