export type FirecrawlErrorCode =
  | 'FIRECRAWL_INVALID_API_KEY'
  | 'FIRECRAWL_FORBIDDEN'
  | 'FIRECRAWL_RATE_LIMITED'
  | 'FIRECRAWL_CREDITS_EXHAUSTED'
  | 'FIRECRAWL_UPSTREAM_ERROR'
  | 'FIRECRAWL_TIMEOUT'
  | 'FIRECRAWL_NETWORK_ERROR'
  | 'FIRECRAWL_INVALID_RESPONSE'
  | 'FIRECRAWL_SCRAPE_FAILED';

export class FirecrawlApiError extends Error {
  constructor(
    public readonly code: FirecrawlErrorCode,
    message: string,
    public readonly httpStatus: number,
    public readonly retryAfter?: string,
  ) {
    super(message);
    this.name = 'FirecrawlApiError';
  }
}

export function firecrawlHttpError(
  status: number,
  retryAfter?: string | null,
): FirecrawlApiError {
  if (status === 401) {
    return new FirecrawlApiError(
      'FIRECRAWL_INVALID_API_KEY',
      'Firecrawl rejected the server API key. Check FIRECRAWL_API_KEY.',
      502,
    );
  }
  if (status === 403) {
    return new FirecrawlApiError(
      'FIRECRAWL_FORBIDDEN',
      'Firecrawl denied this request. Check the account and API key permissions.',
      502,
    );
  }
  if (status === 429) {
    return new FirecrawlApiError(
      'FIRECRAWL_RATE_LIMITED',
      'Firecrawl rate limit reached. Retry after the indicated interval.',
      429,
      retryAfter ?? undefined,
    );
  }
  if (status === 402) {
    return new FirecrawlApiError(
      'FIRECRAWL_CREDITS_EXHAUSTED',
      'The Firecrawl account does not have enough credits to scrape this page.',
      502,
    );
  }
  return new FirecrawlApiError(
    'FIRECRAWL_UPSTREAM_ERROR',
    `Firecrawl returned HTTP ${status}.`,
    502,
  );
}
