import {
  completionErrorCode,
  httpStatusFor,
  type OwnershipFailure,
  PUBLIC_MESSAGES,
  type VerificationErrorCode,
} from './errors.ts';
import { normalizeWebsiteDomain } from '../_shared/domains.ts';
import {
  createLogger,
  describeException,
  getRequestId,
  type LogSink,
  sanitizeDiagnosticText,
  type VerificationLogger,
} from './log.ts';
import { checkOwnership, type OwnershipCheckDeps } from './ownership-check.ts';
import type { ChallengeAction, ChallengeRow, ProjectRow, VerificationStore } from './store.ts';

export type AuthResult =
  | { ok: true; subject: string }
  | { ok: false; reason: 'unauthenticated' | 'misconfigured' };

export type VerifySiteDeps = {
  authenticate: (request: Request) => Promise<AuthResult>;
  parseProjectId: (body: unknown) => string | null;
  store: VerificationStore;
  checks: Omit<OwnershipCheckDeps, 'log'>;
  logSink?: LogSink;
  now?: () => number;
};

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type, x-supabase-api-version',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-expose-headers': 'x-request-id',
  'access-control-max-age': '86400',
  vary: 'Origin, Access-Control-Request-Headers',
};

/** An expected, user-facing outcome. Thrown inside the handler and turned into a JSON response. */
class VerificationFailure extends Error {
  constructor(readonly code: VerificationErrorCode, message?: string) {
    super(message ?? PUBLIC_MESSAGES[code] ?? 'Website verification failed.');
    this.name = 'VerificationFailure';
  }
}

function fail(code: VerificationErrorCode, message?: string): never {
  throw new VerificationFailure(code, message);
}

export async function handleVerifySite(request: Request, deps: VerifySiteDeps): Promise<Response> {
  const now = deps.now ?? Date.now;
  const startedAt = now();
  const requestId = getRequestId(request);
  const log = createLogger(requestId, deps.logSink);
  const secrets: string[] = [];
  let stage = 'request';

  const respond = (status: number, body: Record<string, unknown>) => {
    log('verification.response.sent', { http_status: status, duration_ms: now() - startedAt });
    return Response.json({ ...body, requestId }, {
      status,
      headers: { ...CORS_HEADERS, 'x-request-id': requestId },
    });
  };

  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: { ...CORS_HEADERS, 'x-request-id': requestId } });
  }
  log('verification.request.received', { method: request.method });
  if (request.method !== 'POST') {
    return respond(405, { success: false, verified: false, code: 'INVALID_REQUEST', error: 'Method not allowed' });
  }

  try {
    stage = 'auth';
    log('verification.auth.started');
    const auth = await deps.authenticate(request);
    if (!auth.ok) {
      if (auth.reason === 'misconfigured') throw new Error('Clerk verification is not configured');
      fail('UNAUTHENTICATED');
    }
    log('verification.auth.completed');

    stage = 'request_body';
    const body: unknown = await request.json().catch(() => null);
    const projectId = deps.parseProjectId(body) ?? fail('INVALID_REQUEST');

    stage = 'rate_limit';
    const rateLimit = await deps.store.consumeRateLimit(auth.subject);
    if (rateLimit.error) fail('DATABASE_UNAVAILABLE');
    if (!rateLimit.data) fail('RATE_LIMITED');

    stage = 'authorization';
    const project = await authorize(deps.store, projectId, auth.subject);
    log('verification.authorization.completed', { project_id: project.id, organization_id: project.organization_id });

    stage = 'challenge';
    const challenge = await loadChallenge(deps.store, project.id);
    secrets.push(challenge.token);
    log('verification.challenge.loaded', {
      challenge_id: challenge.id,
      method: challenge.method,
      status: challenge.status,
      attempts: challenge.attempts,
      expires_at: challenge.expires_at,
    });
    const action: ChallengeAction = { projectId: project.id, verificationId: challenge.id, actorUserId: auth.subject };

    if (challenge.status === 'verified') {
      if (project.verification_status !== 'verified' || !project.verified_at) fail('CHALLENGE_NOT_FOUND');
      log('verification.completed', { already_verified: true });
      return respond(200, successBody(project.id, challenge, project.verified_at, true));
    }

    if (new Date(challenge.expires_at).getTime() <= now()) {
      stage = 'challenge_expiry';
      const expiry = await deps.store.complete(action);
      log('verification.database.updated', { outcome: 'expired', recorded: completionErrorCode(expiry.error) === 'CHALLENGE_EXPIRED' });
      fail('CHALLENGE_EXPIRED');
    }

    stage = 'ownership_check';
    const failure = await checkOwnership({
      domain: projectDomain(project),
      normalizedUrl: project.normalized_url,
      method: challenge.method,
      token: challenge.token,
    }, { ...deps.checks, log });

    if (failure) {
      stage = 'record_failure';
      return await recordFailure(deps.store, action, challenge, failure, log, respond);
    }

    stage = 'complete';
    const completed = await deps.store.complete(action);
    if (completed.error || !completed.data) {
      const code = completed.error ? completionErrorCode(completed.error) : 'DATABASE_UPDATE_FAILED';
      log('verification.database.updated', {
        outcome: 'completion_rejected',
        error_code: completed.error?.code ?? 'no_data',
        error_message: sanitizeDiagnosticText(completed.error?.message ?? 'no data returned', secrets),
      });
      fail(code);
    }
    log('verification.database.updated', { outcome: 'verified' });
    log('verification.completed', { already_verified: false });
    return respond(200, successBody(project.id, challenge, completed.data.verified_at, false));
  } catch (error) {
    const expected = error instanceof VerificationFailure;
    const code: VerificationErrorCode = expected ? error.code : 'INTERNAL_ERROR';
    log('verification.failed', {
      stage,
      classification: code,
      expected,
      duration_ms: now() - startedAt,
      ...(expected ? {} : describeException(error, secrets)),
    });
    const message = expected ? error.message : PUBLIC_MESSAGES.INTERNAL_ERROR ?? 'Verification failed.';
    return respond(httpStatusFor(code), { success: false, verified: false, code, error: message, message });
  }
}

async function authorize(store: VerificationStore, projectId: string, subject: string): Promise<ProjectRow> {
  const project = await store.loadProject(projectId);
  if (project.error) fail('DATABASE_UNAVAILABLE');
  if (!project.data) fail('PROJECT_NOT_FOUND');
  const role = await store.loadMemberRole(project.data.organization_id, subject);
  if (role.error) fail('DATABASE_UNAVAILABLE');
  // Non-members must not learn that the project exists.
  if (!role.data) fail('PROJECT_NOT_FOUND');
  if (role.data !== 'owner' && role.data !== 'admin') fail('FORBIDDEN');
  return project.data;
}

async function loadChallenge(store: VerificationStore, projectId: string): Promise<ChallengeRow> {
  const challenge = await store.loadLatestChallenge(projectId);
  if (challenge.error) fail('DATABASE_UNAVAILABLE');
  if (!challenge.data || challenge.data.project_id !== projectId) fail('CHALLENGE_NOT_FOUND');
  return challenge.data;
}

function projectDomain(project: ProjectRow): string {
  try {
    return normalizeWebsiteDomain(project.domain);
  } catch {
    fail('INVALID_WEBSITE_URL', 'The saved website domain is invalid.');
  }
}

async function recordFailure(
  store: VerificationStore,
  action: ChallengeAction,
  challenge: ChallengeRow,
  failure: OwnershipFailure,
  log: VerificationLogger,
  respond: (status: number, body: Record<string, unknown>) => Response,
): Promise<Response> {
  const { error } = await store.recordFailure(action, failure.message);
  log('verification.database.updated', { outcome: 'failed_attempt_recorded', success: !error });
  if (error) fail('DATABASE_UPDATE_FAILED');
  log('verification.failed', { stage: 'ownership_check', classification: failure.code, expected: true });
  return respond(httpStatusFor(failure.code), {
    success: false,
    verified: false,
    status: 'failed',
    method: challenge.method,
    code: failure.code,
    error: failure.message,
    message: failure.message,
  });
}

function successBody(projectId: string, challenge: ChallengeRow, verifiedAt: string, alreadyVerified: boolean) {
  return {
    success: true,
    verified: true,
    status: 'verified',
    method: challenge.method,
    message: alreadyVerified ? 'Website ownership is already verified.' : 'Website verified successfully.',
    projectId,
    verificationId: challenge.id,
    verifiedAt,
  };
}
