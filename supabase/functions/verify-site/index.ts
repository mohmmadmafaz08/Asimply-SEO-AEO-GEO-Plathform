import { z } from 'npm:zod@4.6.7';
import { verifyClerkRequest } from '../_shared/clerk.ts';
import { normalizeWebsiteDomain } from '../_shared/domains.ts';
import { fetchVerifiedText, type OutboundDiagnostic } from '../_shared/outbound.ts';
import { hasSiteVerificationToken } from '../_shared/site-verification-meta.ts';
import { getServiceSupabase } from '../_shared/supabase.ts';

const corsHeaders = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type, x-supabase-api-version',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-expose-headers': 'x-request-id',
  'access-control-max-age': '86400',
  vary: 'Origin, Access-Control-Request-Headers',
};

function getRequestId(request: Request): string {
  const suppliedId = request.headers.get('x-request-id') ?? request.headers.get('sb-request-id');
  return suppliedId && /^[A-Za-z0-9._:-]{1,128}$/.test(suppliedId)
    ? suppliedId
    : crypto.randomUUID();
}

function sanitizeDiagnosticText(value: string, verificationToken?: string): string {
  const withTokenRedacted = verificationToken
    ? value.split(verificationToken).join('[REDACTED]')
    : value;
  return withTokenRedacted
    .replace(/\bBearer\s+(?!token\b)[^\s,;]+/gi, 'Bearer [REDACTED]')
    .replace(
      /\b(authorization|api[_-]?key|secret|token)(\s*[:=]\s*)["']?[^\s"',;}]+["']?/gi,
      '$1$2[REDACTED]',
    );
}

function describeException(error: unknown, verificationToken?: string) {
  if (!(error instanceof Error)) {
    return {
      exception_name: 'UnknownError',
      exception_message: 'A non-Error value was thrown',
      exception_stack: 'unavailable',
    };
  }
  return {
    exception_name: sanitizeDiagnosticText(error.name, verificationToken),
    exception_message: sanitizeDiagnosticText(error.message, verificationToken),
    exception_stack: sanitizeDiagnosticText(error.stack ?? 'unavailable', verificationToken),
  };
}

function createLogger(requestId: string) {
  return (
    event: string,
    details: Record<string, string | number | boolean> = {},
  ): void => {
    console.log(JSON.stringify({
      function: 'verify-site',
      request_id: requestId,
      event,
      ...details,
    }));
  };
}

function jsonResponse(
  requestId: string,
  log: ReturnType<typeof createLogger>,
  status: number,
  body: Record<string, unknown>,
): Response {
  log('response_sent', { http_status: status });
  return Response.json({ ...body, requestId }, {
    status,
    headers: { ...corsHeaders, 'x-request-id': requestId },
  });
}

async function fetchDnsTxt(name: string): Promise<string[]> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=TXT`,
      {
        headers: { accept: 'application/dns-json' },
        signal: controller.signal,
      },
    );
    if (!response.ok) throw new Error(`DNS resolver returned HTTP ${response.status}`);
    const data = await response.text();
    if (data.length > 64 * 1024) throw new Error('DNS response exceeded the size limit');
    const parsed = JSON.parse(data) as {
      Answer?: Array<{ type?: number; data?: string }>;
    };
    return (parsed.Answer ?? [])
      .filter((answer) => answer.type === 16 && typeof answer.data === 'string')
      .map((answer) => (answer.data as string).replace(/^"(.*)"$/, '$1').replace(/"\s+"/g, ''));
  } finally {
    clearTimeout(timeout);
  }
}

async function verifyChallenge(
  domain: string,
  normalizedUrl: string,
  method: string,
  token: string,
  log: ReturnType<typeof createLogger>,
): Promise<string | null> {
  if (method === 'dns_txt') {
    const recordName = `_asimply-verify.${domain}`;
    log('dns_txt_lookup_started', { record_name: recordName });
    const records = await fetchDnsTxt(recordName);
    const matched = records.includes(token);
    log('dns_txt_lookup_completed', { record_count: records.length, matched });
    return matched ? null : 'The exact DNS TXT verification record was not found';
  }

  let rootUrl: URL;
  try {
    rootUrl = new URL(normalizedUrl);
  } catch {
    throw new Error('Project has an invalid normalized URL');
  }
  if (rootUrl.protocol !== 'http:' && rootUrl.protocol !== 'https:') {
    throw new Error('Project URL must use HTTP or HTTPS');
  }
  if (rootUrl.hostname.toLowerCase().replace(/\.$/, '') !== domain) {
    throw new Error('Project domain does not match the normalized URL');
  }

  if (method === 'html_meta') {
    rootUrl.pathname = '/';
    rootUrl.search = '';
    rootUrl.hash = '';
    log('website_url_validated', {
      hostname: rootUrl.hostname,
      protocol: rootUrl.protocol,
      method,
    });
    log('website_html_fetch_started', { hostname: rootUrl.hostname });
    const outboundDiagnostic: OutboundDiagnostic = (event, details) => {
      log(`outbound_${event}`, details);
    };
    const html = await fetchVerifiedText(rootUrl.toString(), {
      onDiagnostic: outboundDiagnostic,
    });
    const matched = hasSiteVerificationToken(html, token);
    log('verification_meta_tag_compared', { matched });
    return matched ? null : 'The exact HTML verification meta tag was not found';
  }

  if (method === 'file_upload') {
    rootUrl.pathname = '/asimply-verify.txt';
    rootUrl.search = '';
    rootUrl.hash = '';
    log('website_url_validated', {
      hostname: rootUrl.hostname,
      protocol: rootUrl.protocol,
      method,
    });
    const fileContent = await fetchVerifiedText(rootUrl.toString(), {
      onDiagnostic: (event, details) => log(`outbound_${event}`, details),
    });
    const matched = fileContent.trim() === token;
    log('verification_file_compared', { matched });
    return matched ? null : 'The exact verification file content was not found';
  }

  return 'Unsupported verification method';
}

Deno.serve(async (request) => {
  const requestId = getRequestId(request);
  const log = createLogger(requestId);
  let stage = 'request_received';
  let verificationToken: string | undefined;
  log('request_received', { method: request.method, path: '/functions/v1/verify-site' });

  if (request.method === 'OPTIONS') {
    log('response_sent', { http_status: 200 });
    return new Response('ok', {
      headers: { ...corsHeaders, 'x-request-id': requestId },
    });
  }
  if (request.method !== 'POST') {
    return jsonResponse(requestId, log, 405, { error: 'Method not allowed' });
  }

  try {
    stage = 'clerk_jwt_validation';
    log('clerk_jwt_validation_started');
    const identity = await verifyClerkRequest(request);
    log('clerk_jwt_validation_completed', { valid: true });

    stage = 'request_body_validation';
    let requestBody: unknown;
    try {
      requestBody = await request.json();
    } catch {
      log('request_body_validation_failed', { reason: 'invalid_json' });
      return jsonResponse(requestId, log, 400, { error: 'Invalid verification request' });
    }
    const payload = z.object({ projectId: z.string().uuid() }).safeParse(requestBody);
    if (!payload.success) {
      log('request_body_validation_failed', {
        reason: 'invalid_project_id',
        issue_count: payload.error.issues.length,
      });
      return jsonResponse(requestId, log, 400, { error: 'Invalid verification request' });
    }
    const projectId = payload.data.projectId;

    const supabase = getServiceSupabase();
    stage = 'rate_limit_check';
    log('rate_limit_check_started');
    const { data: withinRateLimit, error: rateLimitError } = await supabase.rpc(
      'consume_verification_rate_limit',
      {
        p_actor_user_id: identity.subject,
        p_action: 'verify',
        p_max_requests: 10,
        p_window_seconds: 600,
      },
    );
    if (rateLimitError) {
      log('rate_limit_check_failed', {
        error_code: rateLimitError.code ?? 'unknown',
        error_message: sanitizeDiagnosticText(rateLimitError.message),
      });
      return jsonResponse(requestId, log, 503, {
        error: 'Could not validate verification rate limit',
      });
    }
    if (!withinRateLimit) {
      log('rate_limit_exceeded');
      return jsonResponse(requestId, log, 429, {
        error: 'Too many verification attempts. Try again in 10 minutes.',
      });
    }
    log('rate_limit_check_completed', { allowed: true });

    stage = 'project_lookup';
    log('project_lookup_started', { project_id: projectId });
    const { data: project, error: projectError } = await supabase
      .from('projects')
      .select('id,organization_id,domain,normalized_url')
      .eq('id', projectId)
      .maybeSingle();
    if (projectError) {
      log('project_lookup_failed', {
        error_code: projectError.code ?? 'unknown',
        error_message: sanitizeDiagnosticText(projectError.message),
      });
      return jsonResponse(requestId, log, 503, { error: 'Could not load the website project' });
    }
    if (!project) {
      log('project_lookup_completed', { found: false });
      return jsonResponse(requestId, log, 404, {
        error: 'Project not found or access denied',
      });
    }
    log('project_lookup_completed', {
      found: true,
      project_id: project.id,
      organization_id: project.organization_id,
    });

    stage = 'organization_authorization';
    log('organization_authorization_started', {
      project_id: project.id,
      organization_id: project.organization_id,
    });
    const { data: membership, error: membershipError } = await supabase
      .from('organization_members')
      .select('role')
      .eq('organization_id', project.organization_id)
      .eq('user_id', identity.subject)
      .maybeSingle();
    if (membershipError) {
      log('organization_authorization_failed', {
        error_code: membershipError.code ?? 'unknown',
        error_message: sanitizeDiagnosticText(membershipError.message),
      });
      return jsonResponse(requestId, log, 503, {
        error: 'Could not validate project membership',
      });
    }
    const role = membership?.role ?? 'none';
    const authorized = role === 'owner' || role === 'admin';
    log('organization_authorization_completed', { authorized, role });
    if (!authorized) {
      return jsonResponse(requestId, log, 403, {
        error: 'Only organization owners and admins can verify websites',
      });
    }

    stage = 'challenge_lookup';
    log('challenge_lookup_started', { project_id: project.id });
    const { data: challenge, error: challengeError } = await supabase
      .from('site_verifications')
      .select('id,project_id,method,status,token,attempts,expires_at,created_at')
      .eq('project_id', project.id)
      .in('status', ['pending', 'failed'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (challengeError) {
      log('challenge_lookup_failed', {
        error_code: challengeError.code ?? 'unknown',
        error_message: sanitizeDiagnosticText(challengeError.message),
      });
      return jsonResponse(requestId, log, 503, {
        error: 'Could not load the verification challenge',
      });
    }
    if (!challenge) {
      log('challenge_lookup_completed', { found: false });
      return jsonResponse(requestId, log, 404, { error: 'No active verification challenge found' });
    }
    verificationToken = challenge.token;
    const projectMatches = challenge.project_id === project.id;
    log('challenge_lookup_completed', {
      found: true,
      challenge_id: challenge.id,
      challenge_project_matches: projectMatches,
      method: challenge.method,
      status: challenge.status,
      attempts: challenge.attempts,
      expires_at: challenge.expires_at,
    });
    if (!projectMatches) {
      return jsonResponse(requestId, log, 404, { error: 'No active verification challenge found' });
    }

    stage = 'challenge_expiration_check';
    const expired = new Date(challenge.expires_at).getTime() <= Date.now();
    log('challenge_expiration_checked', { expired });
    if (expired) {
      stage = 'expired_challenge_status_update';
      const { error: expirationError } = await supabase.rpc('complete_verification', {
        p_project_id: project.id,
        p_verification_id: challenge.id,
        p_actor_user_id: identity.subject,
      });
      log('expired_challenge_status_update_completed', {
        success: !expirationError,
        error_code: expirationError?.code ?? 'none',
        error_message: expirationError
          ? sanitizeDiagnosticText(expirationError.message, verificationToken)
          : 'none',
      });
      return jsonResponse(requestId, log, 410, { error: 'Verification challenge has expired' });
    }

    stage = 'website_verification';
    log('website_verification_started', {
      project_id: project.id,
      challenge_id: challenge.id,
      method: challenge.method,
    });
    const domain = normalizeWebsiteDomain(project.domain);
    const failure = await verifyChallenge(
      domain,
      project.normalized_url,
      challenge.method,
      challenge.token,
      log,
    );

    if (failure) {
      stage = 'verification_failure_status_update';
      log('verification_failure_status_update_started', { challenge_id: challenge.id });
      const { error: statusError } = await supabase.rpc('record_verification_failure', {
        p_project_id: project.id,
        p_verification_id: challenge.id,
        p_actor_user_id: identity.subject,
        p_last_error: failure,
      });
      log('verification_failure_status_update_completed', {
        success: !statusError,
        error_code: statusError?.code ?? 'none',
        error_message: statusError
          ? sanitizeDiagnosticText(statusError.message, verificationToken)
          : 'none',
      });
      if (statusError) {
        return jsonResponse(requestId, log, 503, {
          error: 'Could not record the verification attempt',
        });
      }
      return jsonResponse(requestId, log, 422, { error: failure, status: 'failed' });
    }

    stage = 'verification_success_status_update';
    log('verification_success_status_update_started', { challenge_id: challenge.id });
    const { data: result, error: completeError } = await supabase.rpc('complete_verification', {
      p_project_id: project.id,
      p_verification_id: challenge.id,
      p_actor_user_id: identity.subject,
    });
    log('verification_success_status_update_completed', {
      success: !completeError && Boolean(result),
      error_code: completeError?.code ?? 'none',
      error_message: completeError
        ? sanitizeDiagnosticText(completeError.message, verificationToken)
        : 'none',
    });
    if (completeError || !result) {
      const forbidden = completeError?.code === '42501';
      return jsonResponse(requestId, log, forbidden ? 403 : 500, {
        error: forbidden
          ? 'Only organization owners and admins can verify websites'
          : 'Could not complete verification',
      });
    }

    return jsonResponse(requestId, log, 200, {
      status: 'verified',
      projectId,
      verificationId: challenge.id,
      verifiedAt: result.verified_at,
    });
  } catch (error) {
    const details = describeException(error, verificationToken);
    log('exception', { stage, ...details });
    if (stage === 'clerk_jwt_validation') {
      log('clerk_jwt_validation_completed', { valid: false });
    }
    const status = stage === 'clerk_jwt_validation' ? 401 : 500;
    const message = error instanceof Error
      ? sanitizeDiagnosticText(error.message, verificationToken)
      : 'Verification request failed';
    return jsonResponse(requestId, log, status, { error: message });
  }
});
