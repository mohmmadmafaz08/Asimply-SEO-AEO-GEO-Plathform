// Bounded HTTP calls to Google: timeout, response size cap, error classification and retries with backoff for
// read requests (Search Console reads are free and idempotent). Credentials, codes and tokens are never logged or put
// into error messages.

export type GoogleErrorCode =
  | 'GOOGLE_AUTH_REVOKED'
  | 'GOOGLE_PERMISSION_DENIED'
  | 'GSC_QUOTA_EXCEEDED'
  | 'GOOGLE_UNAVAILABLE'
  | 'GOOGLE_REQUEST_REJECTED'
  | 'GOOGLE_INVALID_RESPONSE';

export class GoogleApiError extends Error {
  constructor(readonly code: GoogleErrorCode, message: string, readonly status: number | null = null) {
    super(message);
    this.name = 'GoogleApiError';
  }

  get retryable(): boolean {
    return this.code === 'GOOGLE_UNAVAILABLE' || (this.code === 'GSC_QUOTA_EXCEEDED' && this.status === 429);
  }
}

export type HttpDeps = {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
};

export const GOOGLE_LIMITS = {
  timeoutMs: 30_000,
  maxResponseBytes: 16 * 1024 * 1024,
  maxAttempts: 3,
  backoffMs: [1_000, 4_000],
} as const;

const QUOTA_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded', 'dailyLimitExceeded']);

type ErrorBody = { error?: string | { message?: string; status?: string; errors?: { reason?: string }[] } };

/** Maps a Google error response to a stable code. The message is ours, never the body's text. */
export function classifyGoogleError(status: number, body: unknown): GoogleApiError {
  const parsed = (body && typeof body === 'object' ? body : {}) as ErrorBody;
  if (parsed.error === 'invalid_grant') {
    return new GoogleApiError('GOOGLE_AUTH_REVOKED', 'Google no longer accepts the stored authorization (revoked or expired).', status);
  }
  if (parsed.error === 'invalid_client' || parsed.error === 'unauthorized_client') {
    // The server's OAuth client is wrong, not the user's authorization: never treat it as a revocation.
    return new GoogleApiError('GOOGLE_REQUEST_REJECTED', 'Google rejected the OAuth client configuration.', status);
  }
  const reasons = typeof parsed.error === 'object' ? (parsed.error.errors ?? []).map((item) => item.reason ?? '') : [];
  if (status === 429 || reasons.some((reason) => QUOTA_REASONS.has(reason))) {
    return new GoogleApiError('GSC_QUOTA_EXCEEDED', 'The Search Console quota is exhausted for now. Try again in about 15 minutes.', status);
  }
  if (status === 401) {
    return new GoogleApiError('GOOGLE_AUTH_REVOKED', 'Google refused the authorization.', status);
  }
  if (status === 403) {
    return new GoogleApiError('GOOGLE_PERMISSION_DENIED', 'The Google account has no access to this Search Console property.', status);
  }
  if (status >= 500) return new GoogleApiError('GOOGLE_UNAVAILABLE', 'Google is temporarily unavailable.', status);
  return new GoogleApiError('GOOGLE_REQUEST_REJECTED', `Google rejected the request (HTTP ${status}).`, status);
}

async function readCapped(response: Response): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? NaN);
  if (Number.isFinite(declared) && declared > GOOGLE_LIMITS.maxResponseBytes) {
    throw new GoogleApiError('GOOGLE_INVALID_RESPONSE', 'The Google response is too large.', response.status);
  }
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > GOOGLE_LIMITS.maxResponseBytes) {
      await reader.cancel();
      throw new GoogleApiError('GOOGLE_INVALID_RESPONSE', 'The Google response is too large.', response.status);
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder().decode(merged);
}

/** One request. Returns the parsed JSON body of a 2xx response or throws a classified GoogleApiError. */
export async function googleRequest(deps: HttpDeps, url: string, init: RequestInit): Promise<unknown> {
  let response: Response;
  try {
    response = await deps.fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(GOOGLE_LIMITS.timeoutMs) });
  } catch {
    throw new GoogleApiError('GOOGLE_UNAVAILABLE', 'Google could not be reached.');
  }
  const text = await readCapped(response);
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    if (response.ok) throw new GoogleApiError('GOOGLE_INVALID_RESPONSE', 'Google returned a response that is not JSON.', response.status);
  }
  if (!response.ok) throw classifyGoogleError(response.status, body);
  return body;
}

/** A read request with bounded retries (network errors, 5xx, 429) and backoff. */
export async function googleRead(deps: HttpDeps, url: string, init: RequestInit): Promise<{ body: unknown; attempts: number }> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return { body: await googleRequest(deps, url, init), attempts: attempt };
    } catch (error) {
      if (!(error instanceof GoogleApiError) || !error.retryable || attempt >= GOOGLE_LIMITS.maxAttempts) throw error;
      await deps.sleep(GOOGLE_LIMITS.backoffMs[Math.min(attempt - 1, GOOGLE_LIMITS.backoffMs.length - 1)]);
    }
  }
}
