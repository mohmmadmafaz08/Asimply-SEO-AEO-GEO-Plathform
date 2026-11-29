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

    return Response.json({
      challenge: {
        id: challenge.id,
        projectId: challenge.project_id,
        method: challenge.method,
        token: challenge.token,
        status: challenge.status,
        attempts: challenge.attempts,
        expiresAt: challenge.expires_at,
        createdAt: challenge.created_at,
      },
    }, { headers: corsHeaders });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Verification request failed';
    const status = message.includes('Clerk') ? 401 : 400;
    return Response.json({ error: message }, { status, headers: corsHeaders });
  }
});
