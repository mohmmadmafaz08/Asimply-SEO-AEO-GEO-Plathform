import { FirecrawlApiError } from '../firecrawl-errors.ts';
import type { UsageSettlement } from './site-store.ts';

// The page provider (Firecrawl /v2/scrape) as the crawl coordinator sees it, and how each outcome
// is classified and billed. Billing rule (docs.firecrawl.dev/billing): a returned document costs
// 1 credit, including target pages with 4xx status; no document costs 0.

export type ProviderPage = {
  httpStatus: number | null;
  finalUrl: string | null;
  contentType: string | null;
  markdown: string;
  rawHtml: string | null;
  /** As reported by Firecrawl (metadata.creditsUsed), or null when absent. */
  creditsUsed: number | null;
};

export type ScrapePage = (url: string) => Promise<ProviderPage>;

/**
 * provider: the account or key cannot work (stop the crawl).
 * transient: the provider is struggling (retry the URL; repeated failures stop the crawl).
 * page: this page cannot be scraped (retry up to the attempt limit, then fail the URL).
 */
export type ProviderFailure = {
  scope: 'provider' | 'transient' | 'page';
  code: string;
  retryAfterMs?: number;
  usage: UsageSettlement;
};

const NO_CHARGE: UsageSettlement = { outcome: 'failed', credits: 0, basis: 'estimated' };
const MAX_BACKOFF_MS = 60_000;

function retryAfterMs(value: string | undefined): number {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(Math.ceil(seconds * 1000), MAX_BACKOFF_MS) : 30_000;
}

/** Returns null for errors that are not provider answers (they are retried as step failures). */
export function classifyProviderError(error: unknown): ProviderFailure | null {
  if (!(error instanceof FirecrawlApiError)) return null;
  switch (error.code) {
    case 'FIRECRAWL_INVALID_API_KEY':
    case 'FIRECRAWL_FORBIDDEN':
    case 'FIRECRAWL_CREDITS_EXHAUSTED':
      return { scope: 'provider', code: error.code, usage: NO_CHARGE };
    case 'FIRECRAWL_RATE_LIMITED':
      return { scope: 'transient', code: error.code, retryAfterMs: retryAfterMs(error.retryAfter), usage: NO_CHARGE };
    case 'FIRECRAWL_SCRAPE_FAILED':
      return { scope: 'page', code: error.code, usage: NO_CHARGE };
    case 'FIRECRAWL_TIMEOUT':
    case 'FIRECRAWL_NETWORK_ERROR':
      // The request may or may not have been processed (and billed).
      return { scope: 'transient', code: error.code, usage: { outcome: 'unknown', credits: null, basis: 'unknown' } };
    default:
      return { scope: 'transient', code: error.code, usage: { outcome: 'failed', credits: null, basis: 'unknown' } };
  }
}

export function successUsage(creditsUsed: number | null): UsageSettlement {
  return creditsUsed === null
    ? { outcome: 'succeeded', credits: 1, basis: 'estimated' }
    : { outcome: 'succeeded', credits: creditsUsed, basis: 'reported' };
}
