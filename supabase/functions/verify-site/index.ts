import { z } from 'npm:zod@4.6.7';
import { ClerkConfigurationError, verifyClerkRequest } from '../_shared/clerk.ts';
import { fetchVerifiedText } from '../_shared/outbound.ts';
import { getServiceSupabase } from '../_shared/supabase.ts';
import { resolveTxtOverHttps } from './dns-txt.ts';
import { type AuthResult, handleVerifySite } from './handler.ts';
import type { ChallengeRow, ProjectRow, VerificationStore } from './store.ts';

const requestSchema = z.object({ projectId: z.string().uuid() });

async function authenticate(request: Request): Promise<AuthResult> {
  try {
    const identity = await verifyClerkRequest(request);
    return { ok: true, subject: identity.subject };
  } catch (error) {
    return { ok: false, reason: error instanceof ClerkConfigurationError ? 'misconfigured' : 'unauthenticated' };
  }
}

function createStore(): VerificationStore {
  // Created on first use so a configuration error is reported through the handler.
  let client: ReturnType<typeof getServiceSupabase> | undefined;
  const db = () => (client ??= getServiceSupabase());
  return {
    consumeRateLimit: async (actorUserId) => {
      const { data, error } = await db().rpc('consume_verification_rate_limit', {
        p_actor_user_id: actorUserId,
        p_action: 'verify',
        p_max_requests: 10,
        p_window_seconds: 600,
      });
      return { data: data === true, error };
    },
    loadProject: async (projectId) => {
      const { data, error } = await db()
        .from('projects')
        .select('id,organization_id,domain,normalized_url,verification_status,verified_at')
        .eq('id', projectId)
        .maybeSingle<ProjectRow>();
      return { data, error };
    },
    loadMemberRole: async (organizationId, actorUserId) => {
      const { data, error } = await db()
        .from('organization_members')
        .select('role')
        .eq('organization_id', organizationId)
        .eq('user_id', actorUserId)
        .maybeSingle<{ role: string }>();
      return { data: data?.role ?? null, error };
    },
    loadLatestChallenge: async (projectId) => {
      const { data, error } = await db()
        .from('site_verifications')
        .select('id,project_id,method,status,token,attempts,expires_at,created_at')
        .eq('project_id', projectId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle<ChallengeRow>();
      return { data, error };
    },
    recordFailure: async (action, reason) => {
      const { error } = await db().rpc('record_verification_failure', {
        p_project_id: action.projectId,
        p_verification_id: action.verificationId,
        p_actor_user_id: action.actorUserId,
        p_last_error: reason,
      });
      return { error };
    },
    complete: async (action) => {
      const { data, error } = await db().rpc('complete_verification', {
        p_project_id: action.projectId,
        p_verification_id: action.verificationId,
        p_actor_user_id: action.actorUserId,
      });
      const verifiedAt = typeof data?.verified_at === 'string' ? data.verified_at : null;
      return { data: verifiedAt ? { verified_at: verifiedAt } : null, error };
    },
  };
}

Deno.serve((request) =>
  handleVerifySite(request, {
    authenticate,
    parseProjectId: (body) => {
      const parsed = requestSchema.safeParse(body);
      return parsed.success ? parsed.data.projectId : null;
    },
    store: createStore(),
    checks: { fetchText: fetchVerifiedText, resolveTxt: resolveTxtOverHttps },
  })
);
