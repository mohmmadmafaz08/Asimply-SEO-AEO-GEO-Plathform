// JSON responses of the search-console function and the mapping of provider and crypto errors to stable API errors.
import { GoogleApiError } from '../_shared/seo/google/http.ts';
import { TokenCryptoError } from '../_shared/seo/token-crypto.ts';

export const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type, x-supabase-api-version',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-max-age': '86400',
  vary: 'Origin, Access-Control-Request-Headers',
};

export function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return Response.json(body, { status, headers: CORS_HEADERS });
}

export function failure(status: number, code: string, message: string): Response {
  return jsonResponse({ success: false, error: { code, message } }, status);
}

const GOOGLE_STATUS: Record<string, [number, string]> = {
  GOOGLE_AUTH_REVOKED: [409, 'GSC_REAUTH_REQUIRED'],
  GOOGLE_PERMISSION_DENIED: [403, 'GSC_PERMISSION_DENIED'],
  GSC_QUOTA_EXCEEDED: [429, 'GSC_QUOTA_EXCEEDED'],
  GOOGLE_UNAVAILABLE: [503, 'GOOGLE_UNAVAILABLE'],
  GOOGLE_REQUEST_REJECTED: [502, 'GOOGLE_REQUEST_REJECTED'],
  GOOGLE_INVALID_RESPONSE: [502, 'GOOGLE_INVALID_RESPONSE'],
};

/** A response for an error thrown by a Google call or by token decryption; anything else is a generic 503. */
export function errorResponse(error: unknown): Response {
  if (error instanceof GoogleApiError) {
    const [status, code] = GOOGLE_STATUS[error.code] ?? [502, 'GOOGLE_REQUEST_REJECTED'];
    const message = code === 'GSC_REAUTH_REQUIRED' ? 'Google no longer accepts the authorization. Reconnect Search Console.' : error.message;
    return failure(status, code, message);
  }
  if (error instanceof TokenCryptoError) {
    return error.code === 'ENCRYPTION_NOT_CONFIGURED'
      ? failure(503, 'GSC_NOT_CONFIGURED', 'Google Search Console is not configured on this server.')
      : failure(409, 'GSC_REAUTH_REQUIRED', 'The stored authorization can no longer be used. Reconnect Search Console.');
  }
  return failure(503, 'GSC_REQUEST_FAILED', 'The Search Console request failed. Try again shortly.');
}

/** The error requires a new Google authorization (the stored one is unusable). */
export function needsReauthorization(error: unknown): boolean {
  return (error instanceof GoogleApiError && error.code === 'GOOGLE_AUTH_REVOKED')
    || (error instanceof TokenCryptoError && error.code === 'TOKEN_DECRYPT_FAILED');
}
