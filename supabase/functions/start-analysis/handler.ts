import {
  authorizeStartAnalysis,
  type StartAnalysisMembership,
  type StartAnalysisProject,
} from '../_shared/start-analysis.ts';

export type AnalysisScope = 'homepage' | 'site';

export type RunSummary = {
  id: string;
  status: string;
  stage: string;
  createdAt: string;
};

export type StartAnalysisDeps = {
  authenticate: (request: Request) => Promise<{ ok: true; subject: string } | { ok: false; misconfigured: boolean }>;
  parseProjectId: (body: unknown) => string | null;
  configured: () => { events: boolean; fetching: boolean };
  /** Full-site analysis is off unless the server explicitly enables it (local development only, see index.ts). */
  siteScopeEnabled: () => boolean;
  loadProject: (projectId: string) => Promise<
    { ok: true; project: (StartAnalysisProject & { organizationId: string }) | null } | { ok: false }
  >;
  loadMembership: (organizationId: string, subject: string) => Promise<
    { ok: true; membership: StartAnalysisMembership | null } | { ok: false }
  >;
  createRun: (projectId: string, subject: string, scope: AnalysisScope) => Promise<
    { ok: true; runId: string; created: boolean } | { ok: false; code: string | null; message: string }
  >;
  /** Best effort: a failure leaves the outbox row pending for reconciliation. */
  dispatch: (runId: string) => Promise<void>;
  loadRun: (runId: string) => Promise<RunSummary | null>;
  log?: (event: string, details: Record<string, string | number | boolean>) => void;
};

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type, x-supabase-api-version',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-max-age': '86400',
  vary: 'Origin, Access-Control-Request-Headers',
};

const MAX_BODY_BYTES = 4_096;

/** The requested scope: homepage when absent, null when it is not a known scope. */
function parseScope(body: unknown): AnalysisScope | null {
  const scope = body && typeof body === 'object' ? (body as { scope?: unknown }).scope : undefined;
  if (scope === undefined) return 'homepage';
  return scope === 'homepage' || scope === 'site' ? scope : null;
}

function failure(status: number, code: string, message: string): Response {
  return Response.json({ success: false, error: { code, message } }, { status, headers: CORS_HEADERS });
}

// Database errors raised by create_analysis_run, mapped to stable API errors.
const RUN_ERRORS: Record<string, [number, string, string]> = {
  '42501': [403, 'INSUFFICIENT_PROJECT_PERMISSION', 'An owner, admin, or editor role is required to start analysis.'],
  P0002: [404, 'PROJECT_NOT_FOUND', 'Project not found or access denied.'],
  AV001: [409, 'WEBSITE_NOT_VERIFIED', 'Verify website ownership before starting analysis.'],
  AV002: [409, 'BUSINESS_CONTEXT_REQUIRED', 'Save business context before starting analysis.'],
  AV003: [409, 'PROJECT_ARCHIVED', 'Restore this project before starting analysis.'],
};

async function readBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function handleStartAnalysis(request: Request, deps: StartAnalysisDeps): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (request.method !== 'POST') return failure(405, 'METHOD_NOT_ALLOWED', 'Only POST requests are supported.');

  const auth = await deps.authenticate(request);
  if (!auth.ok) {
    return auth.misconfigured
      ? failure(503, 'CLERK_NOT_CONFIGURED', 'Clerk authentication is not configured for this function.')
      : failure(401, 'UNAUTHENTICATED', 'A valid Clerk bearer token is required.');
  }
  const body = await readBody(request);
  const projectId = deps.parseProjectId(body);
  const scope = parseScope(body);
  if (!projectId || !scope) return failure(400, 'INVALID_REQUEST', 'Provide a valid project ID and analysis scope.');

  const loaded = await deps.loadProject(projectId);
  if (!loaded.ok) return failure(503, 'PROJECT_LOOKUP_FAILED', 'Could not load the website project.');
  let membership: StartAnalysisMembership | null = null;
  if (loaded.project) {
    const member = await deps.loadMembership(loaded.project.organizationId, auth.subject);
    if (!member.ok) return failure(503, 'MEMBERSHIP_LOOKUP_FAILED', 'Could not validate project membership.');
    membership = member.membership;
  }
  const access = authorizeStartAnalysis(loaded.project, membership);
  if (!access.allowed) return failure(access.status, access.code, access.message);

  const configured = deps.configured();
  if (!configured.events || !configured.fetching) {
    return failure(503, 'ANALYSIS_NOT_CONFIGURED', 'Background analysis is not configured on the server yet.');
  }

  if (scope === 'site' && !deps.siteScopeEnabled()) {
    return failure(403, 'SITE_ANALYSIS_DISABLED', 'Full-site analysis is not enabled on this server.');
  }

  const created = await deps.createRun(projectId, auth.subject, scope);
  if (!created.ok) {
    if (created.code === 'AL001' || created.code === 'AL002' || created.code === 'AL003') {
      return failure(429, 'USAGE_LIMIT_REACHED', created.message);
    }
    const mapped = created.code ? RUN_ERRORS[created.code] : undefined;
    return mapped
      ? failure(mapped[0], mapped[1], mapped[2])
      : failure(503, 'ANALYSIS_START_FAILED', 'The analysis could not be started. Try again shortly.');
  }
  deps.log?.('analysis.run.requested', { run_id: created.runId, created: created.created });

  // The run and its outbox row are already committed. If this send fails, the
  // reconciliation job (and the next start request) will deliver it.
  try {
    await deps.dispatch(created.runId);
  } catch {
    deps.log?.('analysis.dispatch.deferred', { run_id: created.runId });
  }

  const run = await deps.loadRun(created.runId);
  if (!run) return failure(503, 'ANALYSIS_START_FAILED', 'The analysis was created but could not be loaded.');
  return Response.json(
    { success: true, created: created.created, run },
    { status: created.created ? 202 : 200, headers: CORS_HEADERS },
  );
}
