import type { OutboundError, OutboundErrorCode } from '../_shared/outbound.ts';

export type VerificationErrorCode =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'INVALID_REQUEST'
  | 'RATE_LIMITED'
  | 'PROJECT_NOT_FOUND'
  | 'INVALID_WEBSITE_URL'
  | 'CHALLENGE_NOT_FOUND'
  | 'CHALLENGE_EXPIRED'
  | 'CHALLENGE_SUPERSEDED'
  | 'WEBSITE_UNREACHABLE'
  | 'WEBSITE_TIMEOUT'
  | 'INVALID_WEBSITE_RESPONSE'
  | 'META_TAG_NOT_FOUND'
  | 'VERIFICATION_TOKEN_MISMATCH'
  | 'VERIFICATION_FILE_MISMATCH'
  | 'DNS_RECORD_NOT_FOUND'
  | 'DNS_LOOKUP_FAILED'
  | 'UNSUPPORTED_METHOD'
  | 'DATABASE_UNAVAILABLE'
  | 'DATABASE_UPDATE_FAILED'
  | 'INTERNAL_ERROR';

const HTTP_STATUS: Record<VerificationErrorCode, number> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  INVALID_REQUEST: 400,
  RATE_LIMITED: 429,
  PROJECT_NOT_FOUND: 404,
  INVALID_WEBSITE_URL: 422,
  CHALLENGE_NOT_FOUND: 404,
  CHALLENGE_EXPIRED: 410,
  CHALLENGE_SUPERSEDED: 409,
  WEBSITE_UNREACHABLE: 422,
  WEBSITE_TIMEOUT: 422,
  INVALID_WEBSITE_RESPONSE: 422,
  META_TAG_NOT_FOUND: 422,
  VERIFICATION_TOKEN_MISMATCH: 422,
  VERIFICATION_FILE_MISMATCH: 422,
  DNS_RECORD_NOT_FOUND: 422,
  DNS_LOOKUP_FAILED: 422,
  UNSUPPORTED_METHOD: 422,
  DATABASE_UNAVAILABLE: 503,
  DATABASE_UPDATE_FAILED: 503,
  INTERNAL_ERROR: 500,
};

export function httpStatusFor(code: VerificationErrorCode): number {
  return HTTP_STATUS[code];
}

/** A failed ownership check: the website was reached (or not) but did not prove ownership. */
export type OwnershipFailure = {
  code: VerificationErrorCode;
  message: string;
};

const OUTBOUND_TO_VERIFICATION: Record<OutboundErrorCode, VerificationErrorCode> = {
  INVALID_WEBSITE_URL: 'INVALID_WEBSITE_URL',
  UNSAFE_DESTINATION: 'INVALID_WEBSITE_URL',
  DNS_RESOLUTION_FAILED: 'WEBSITE_UNREACHABLE',
  WEBSITE_UNREACHABLE: 'WEBSITE_UNREACHABLE',
  WEBSITE_TIMEOUT: 'WEBSITE_TIMEOUT',
  TOO_MANY_REDIRECTS: 'INVALID_WEBSITE_RESPONSE',
  REDIRECT_LOOP: 'INVALID_WEBSITE_RESPONSE',
  RESPONSE_TOO_LARGE: 'INVALID_WEBSITE_RESPONSE',
  RESPONSE_READ_FAILED: 'INVALID_WEBSITE_RESPONSE',
  INVALID_HTTP_RESPONSE: 'INVALID_WEBSITE_RESPONSE',
  HTTP_ERROR_STATUS: 'INVALID_WEBSITE_RESPONSE',
  // Only link checks set a send window; verification requests never raise this.
  SEND_WINDOW_EXPIRED: 'WEBSITE_UNREACHABLE',
  // Only authenticated requests (fetchVerifiedRequest, WordPress) refuse a request before sending; verification never does.
  REQUEST_REFUSED: 'INVALID_WEBSITE_URL',
};

export function ownershipFailureFromOutbound(error: OutboundError): OwnershipFailure {
  return { code: OUTBOUND_TO_VERIFICATION[error.code], message: `${error.message}.` };
}

type RpcError = { code?: string | null; message: string } | null | undefined;

/** Maps an error from the complete_verification RPC to a stable API error. */
export function completionErrorCode(error: RpcError): VerificationErrorCode {
  if (error?.code === '42501') return 'FORBIDDEN';
  if (error?.code === 'AS001') return 'CHALLENGE_SUPERSEDED';
  if (error?.code === 'P0002' && /expired/i.test(error.message)) return 'CHALLENGE_EXPIRED';
  if (error?.code === 'P0002') return 'CHALLENGE_NOT_FOUND';
  return 'DATABASE_UPDATE_FAILED';
}

export const PUBLIC_MESSAGES: Partial<Record<VerificationErrorCode, string>> = {
  UNAUTHENTICATED: 'Sign in again to verify this website.',
  FORBIDDEN: 'Only organization owners and admins can verify websites.',
  INVALID_REQUEST: 'Invalid verification request.',
  RATE_LIMITED: 'Too many verification attempts. Try again in 10 minutes.',
  PROJECT_NOT_FOUND: 'Project not found or access denied.',
  CHALLENGE_NOT_FOUND: 'No active verification challenge was found. Generate a new verification token.',
  CHALLENGE_EXPIRED: 'This verification token has expired. Generate a new token and add it to your website.',
  CHALLENGE_SUPERSEDED: 'A newer verification token was generated. Add the latest token to your website and try again.',
  DATABASE_UNAVAILABLE: 'Verification is temporarily unavailable. Try again shortly.',
  DATABASE_UPDATE_FAILED: 'The verification result could not be saved. Try again shortly.',
  INTERNAL_ERROR: 'Verification failed because of an unexpected server error. Try again shortly.',
};
