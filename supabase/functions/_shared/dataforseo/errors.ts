// DataForSEO error classification. The API answers HTTP 200 for nearly everything and reports the outcome in the
// body's `status_code` (20000 ok); HTTP 401/402/404/500 cover only a few conditions (docs: appendix/errors).
export type DataForSeoErrorCode =
  | 'DATAFORSEO_NOT_CONFIGURED'
  | 'DATAFORSEO_INVALID_CREDENTIALS'
  | 'DATAFORSEO_ACCESS_DENIED'
  | 'DATAFORSEO_INSUFFICIENT_FUNDS'
  | 'DATAFORSEO_COST_LIMIT'
  | 'DATAFORSEO_RATE_LIMITED'
  | 'DATAFORSEO_INVALID_REQUEST'
  | 'DATAFORSEO_UPSTREAM_ERROR'
  | 'DATAFORSEO_TIMEOUT'
  | 'DATAFORSEO_NETWORK_ERROR'
  | 'DATAFORSEO_INVALID_RESPONSE';

export class DataForSeoApiError extends Error {
  constructor(
    public readonly code: DataForSeoErrorCode,
    message: string,
    /** True only when the request was refused before any work, so a retry cannot double-charge. */
    public readonly retryable: boolean,
    public readonly providerStatus?: number,
  ) {
    super(message);
    this.name = 'DataForSeoApiError';
  }
}

const OK = new Set([20000, 20100]);

export function isSuccessStatus(status: number): boolean {
  return OK.has(status);
}

/** Classifies a non-success DataForSEO status (body `status_code`, or an HTTP status when the body is unusable). */
export function dataForSeoError(status: number): DataForSeoApiError {
  const make = (code: DataForSeoErrorCode, message: string, retryable = false) =>
    new DataForSeoApiError(code, message, retryable, status);
  if (status === 401 || status === 40100) return make('DATAFORSEO_INVALID_CREDENTIALS', 'DataForSEO rejected the server credentials. Check DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD.');
  if (status === 40104 || status === 40207 || status === 40201) return make('DATAFORSEO_ACCESS_DENIED', 'DataForSEO denied access for this account (verification, IP allowlist or account review).');
  if (status === 402 || status === 40200 || status === 40210) return make('DATAFORSEO_INSUFFICIENT_FUNDS', 'The DataForSEO account balance is too low for this request.');
  if (status === 40203) return make('DATAFORSEO_COST_LIMIT', 'The DataForSEO account cost limit has been reached.');
  if (status === 40202 || status === 40209) return make('DATAFORSEO_RATE_LIMITED', 'DataForSEO rate limit reached.', true);
  if (status === 404 || (status >= 40000 && status < 50000)) return make('DATAFORSEO_INVALID_REQUEST', `DataForSEO refused the request (status ${status}).`);
  // HTTP 500 is a whole-request failure before any task ran; body-level 5xxxx codes may follow billed work.
  return make('DATAFORSEO_UPSTREAM_ERROR', `DataForSEO failed (status ${status}).`, status === 500);
}
