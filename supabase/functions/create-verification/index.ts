import { z } from 'npm:zod@4.6.7';
import { verifyClerkRequest } from '../_shared/clerk.ts';
import { normalizeWebsiteDomain } from '../_shared/domains.ts';
import { getServiceSupabase } from '../_shared/supabase.ts';

const corsHeaders = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type, x-supabase-api-version',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-max-age': '86400',
  vary: 'Origin, Access-Control-Request-Headers',
};

// A pending challenge is reused only if it stays valid long enough to publish the token.
const REUSE_MIN_REMAINING_MS = 60 * 60 * 1000;

type ChallengeRecord = {
  id: string;
  project_id: string;
  method: string;
  token: string;
  status: string;
  attempts: number;
  expires_at: string;
  created_at: string;
};

function toChallengeResponse(challenge: ChallengeRecord) {
  return {
    id: challenge.id,
    projectId: challenge.project_id,
    method: challenge.method,
    token: challenge.token,
    status: challenge.status,
    attempts: challenge.attempts,
    expiresAt: challenge.expires_at,
    createdAt: challenge.created_at,
  };
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, {
      status: 405,
      headers: corsHeaders,
    });
  }

  try {
    const identity = await verifyClerkRequest(request);
    const payload = z.object({
      projectId: z.string().uuid(),
      method: z.enum(['dns_txt', 'html_meta', 'file_upload']),
    }).safeParse(await request.json());
    if (!payload.success) {
      return Response.json({ error: 'Invalid verification request' }, {
        status: 400,
        headers: corsHeaders,
      });
    }

    const supabase = getServiceSupabase();
    const { data: withinRateLimit, error: rateLimitError } = await supabase.rpc(
      'consume_verification_rate_limit',
      {
        p_actor_user_id: identity.subject,
        p_action: 'create',
        p_max_requests: 20,
        p_window_seconds: 600,
      },
    );
    if (rateLimitError) {
      return Response.json({ error: 'Could not validate verification rate limit' }, {
        status: 503,
        headers: corsHeaders,
      });
    }
    if (!withinRateLimit) {
      return Response.json({ error: 'Too many verification requests. Try again in 10 minutes.' }, {
        status: 429,
        headers: corsHeaders,
      });
    }

    const { data: project, error: projectError } = await supabase
      .from('projects')
      .select('id,organization_id,domain,normalized_url')
      .eq('id', payload.data.projectId)
      .maybeSingle();
    if (projectError || !project) {
      return Response.json({ error: 'Project not found or access denied' }, {
        status: 404,
        headers: corsHeaders,
      });
    }
    normalizeWebsiteDomain(project.domain);

    // Reuse the current challenge so reloading the page does not invalidate a token the
    // user has already published. Owner/admin is checked here because this path returns
    // a token without going through create_verification_challenge.
    const { data: membership, error: membershipError } = await supabase
      .from('organization_members')
      .select('role')
      .eq('organization_id', project.organization_id)
      .eq('user_id', identity.subject)
      .maybeSingle();
    if (membershipError) {
      return Response.json({ error: 'Could not validate project membership' }, {
        status: 503,
        headers: corsHeaders,
      });
    }
    if (!membership) {
      return Response.json({ error: 'Project not found or access denied' }, {
        status: 404,
        headers: corsHeaders,
      });
    }
    if (membership.role !== 'owner' && membership.role !== 'admin') {
      return Response.json({ error: 'Only organization owners and admins can initiate verification' }, {
        status: 403,
        headers: corsHeaders,
      });
    }

    const reuseUntil = new Date(Date.now() + REUSE_MIN_REMAINING_MS).toISOString();
    const { data: current, error: currentError } = await supabase
      .from('site_verifications')
      .select('id,project_id,method,token,status,attempts,expires_at,created_at')
      .eq('project_id', project.id)
      .eq('status', 'pending')
      .eq('method', payload.data.method)
      .gt('expires_at', reuseUntil)
      .maybeSingle();
    if (currentError) {
      return Response.json({ error: 'Could not load the verification challenge' }, {
        status: 503,
        headers: corsHeaders,
      });
    }
    if (current) {
      return Response.json({ challenge: toChallengeResponse(current) }, { headers: corsHeaders });
    }

    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const token = `asimply-verification-${Array.from(bytes, (byte) =>
      byte.toString(16).padStart(2, '0')
    ).join('')}`;
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    const { data: challenge, error } = await supabase.rpc(
      'create_verification_challenge',
      {
        p_project_id: payload.data.projectId,
        p_actor_user_id: identity.subject,
        p_method: payload.data.method,
        p_token: token,
        p_expires_at: expiresAt,
      },
    );
    if (error || !challenge) {
      const forbidden = error?.code === '42501';
      return Response.json({
        error: forbidden
          ? 'Only organization owners and admins can initiate verification'
          : 'Could not create verification challenge',
      }, {
        status: forbidden ? 403 : 400,
        headers: corsHeaders,
      });
    }

    return Response.json({ challenge: toChallengeResponse(challenge) }, { headers: corsHeaders });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Verification request failed';
    const status = message.includes('Clerk') ? 401 : 400;
    return Response.json({ error: message }, { status, headers: corsHeaders });
  }
});
