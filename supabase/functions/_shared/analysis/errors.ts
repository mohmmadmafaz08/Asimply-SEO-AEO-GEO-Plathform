import { FirecrawlApiError } from '../firecrawl-errors.ts';
import { PublicWebsiteUrlError } from '../public-website-url.ts';

/**
 * A failure with a stable code that is stored on the run and shown to the user.
 * Inngest serializes errors before onFailure sees them, so the code is also encoded
 * in the message as "[CODE] reason" and parsed back by failureReason().
 */
export class AnalysisError extends Error {
  constructor(
    readonly code: string,
    readonly reason: string,
    readonly retryable: boolean,
  ) {
    super(`[${code}] ${reason}`);
    this.name = 'AnalysisError';
  }
}

const ENCODED = /^\[([A-Z0-9_]{1,64})\] ([\s\S]+)$/;

const RETRYABLE_FIRECRAWL = new Set([
  'FIRECRAWL_RATE_LIMITED',
  'FIRECRAWL_UPSTREAM_ERROR',
  'FIRECRAWL_TIMEOUT',
  'FIRECRAWL_NETWORK_ERROR',
  'FIRECRAWL_INVALID_RESPONSE',
]);

/** Firecrawl received the request (it answered), so it counts as a provider request. */
export function firecrawlReceivedRequest(error: unknown): boolean {
  return error instanceof FirecrawlApiError && error.code !== 'FIRECRAWL_NETWORK_ERROR' &&
    error.code !== 'FIRECRAWL_TIMEOUT';
}

export function toAnalysisError(error: unknown): AnalysisError {
  if (error instanceof AnalysisError) return error;
  if (error instanceof FirecrawlApiError) {
    return new AnalysisError(error.code, error.message, RETRYABLE_FIRECRAWL.has(error.code));
  }
  if (error instanceof PublicWebsiteUrlError) {
    return new AnalysisError(
      error.code === 'dns_resolution_failed' ? 'WEBSITE_DNS_FAILED' : 'WEBSITE_URL_UNSAFE',
      error.message,
      error.code === 'dns_resolution_failed',
    );
  }
  return new AnalysisError('ANALYSIS_FAILED', 'The analysis failed because of an unexpected error.', true);
}

/** A short, user-safe reason for a failed run, from a live or serialized final error. */
export function failureReason(error: unknown): { code: string; message: string } {
  if (error instanceof Error && !(error instanceof AnalysisError)) {
    const match = ENCODED.exec(error.message);
    if (match) return { code: match[1], message: match[2].slice(0, 500) };
  }
  const analysisError = toAnalysisError(error);
  return { code: analysisError.code, message: analysisError.reason.slice(0, 500) };
}
