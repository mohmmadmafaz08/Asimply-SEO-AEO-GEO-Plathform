import { z } from 'npm:zod@4.6.7';
import type { ProviderPage } from './crawl/provider.ts';
import { firecrawlBaseUrl } from './firecrawl-endpoint.ts';
import { FirecrawlApiError, firecrawlHttpError } from './firecrawl-errors.ts';
import { reportedCredits } from './firecrawl-usage.ts';

const FIRECRAWL_TIMEOUT_MS = 45_000;
const FIRECRAWL_PAGE_TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_ERROR_LENGTH = 240;

const scrapeResponseSchema = z.object({
  success: z.boolean(),
  data: z.object({
    markdown: z.string().optional(),
    rawHtml: z.string().optional(),
    links: z.array(z.string()).optional(),
    metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  }).optional(),
  error: z.string().optional(),
}).passthrough();

export interface FirecrawlScrapeResult {
  markdown: string;
  links: string[];
  title: string | null;
  metaDescription: string | null;
  httpStatus: number | null;
  finalUrl: string | null;
  /** Credits Firecrawl reported for this request, or null when the response did not say. */
  creditsUsed: number | null;
}

function metadataString(
  metadata: Record<string, unknown> | null | undefined,
  ...keys: string[]
): string | null {
  for (const key of keys) {
    const value = metadata?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function metadataHttpStatus(metadata: Record<string, unknown> | null | undefined): number | null {
  const value = metadata?.statusCode;
  return typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599
    ? value
    : null;
}

async function readLimitedText(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';

  const decoder = new TextDecoder();
  const chunks: string[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new FirecrawlApiError(
          'FIRECRAWL_INVALID_RESPONSE',
          'Firecrawl returned a response that exceeded the size limit.',
          502,
        );
      }
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return chunks.join('');
  } finally {
    reader.releaseLock();
  }
}

function safeErrorMessage(value: string | undefined): string | null {
  const message = value?.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return message ? message.slice(0, MAX_ERROR_LENGTH) : null;
}

type ScrapeData = z.infer<typeof scrapeResponseSchema> & { data: NonNullable<z.infer<typeof scrapeResponseSchema>['data']> };

export class FirecrawlClient {
  private readonly scrapeUrl: string;

  constructor(
    private readonly apiKey: string,
    private readonly fetcher: typeof fetch = fetch,
    baseUrl: string = firecrawlBaseUrl(undefined),
  ) {
    this.scrapeUrl = `${baseUrl}/v2/scrape`;
  }

  /** Homepage analysis (M2): main-content markdown and link URLs. */
  async scrape(url: string): Promise<FirecrawlScrapeResult> {
    const { payload, parsed } = await this.request(url, ['markdown', 'links']);
    const metadata = parsed.data.metadata;
    return {
      markdown: parsed.data.markdown ?? '',
      links: parsed.data.links ?? [],
      title: metadataString(metadata, 'title'),
      metaDescription: metadataString(metadata, 'description', 'og:description', 'ogDescription'),
      httpStatus: metadataHttpStatus(metadata),
      finalUrl: metadataString(metadata, 'url', 'sourceURL'),
      creditsUsed: reportedCredits(payload),
    };
  }

  /**
   * Site crawl (M4): rendered HTML for our own extraction plus markdown for word counts. Firecrawl's
   * links, images and metadata are not used for SEO fields (M4.0 spike: they are scoped to main
   * content or include inlined iframe documents).
   */
  async scrapePage(url: string): Promise<ProviderPage> {
    const { payload, parsed } = await this.request(url, ['markdown', 'rawHtml']);
    const metadata = parsed.data.metadata;
    return {
      markdown: parsed.data.markdown ?? '',
      rawHtml: parsed.data.rawHtml ?? null,
      httpStatus: metadataHttpStatus(metadata),
      finalUrl: metadataString(metadata, 'url', 'sourceURL'),
      contentType: metadataString(metadata, 'contentType'),
      creditsUsed: reportedCredits(payload),
    };
  }

  private async request(url: string, formats: string[]): Promise<{ payload: unknown; parsed: ScrapeData }> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), FIRECRAWL_TIMEOUT_MS);
    try {
      let response: Response;
      try {
        response = await this.fetcher(this.scrapeUrl, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${this.apiKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            url,
            formats,
            onlyMainContent: true,
            maxAge: 0,
            timeout: FIRECRAWL_PAGE_TIMEOUT_MS,
          }),
          signal: controller.signal,
        });
      } catch {
        if (controller.signal.aborted) {
          throw new FirecrawlApiError(
            'FIRECRAWL_TIMEOUT',
            'The Firecrawl scrape request timed out.',
            504,
          );
        }
        throw new FirecrawlApiError(
          'FIRECRAWL_NETWORK_ERROR',
          'Could not connect to the Firecrawl API.',
          502,
        );
      }

      if (!response.ok) {
        throw firecrawlHttpError(response.status, response.headers.get('retry-after'));
      }

      let payload: unknown;
      try {
        payload = JSON.parse(await readLimitedText(response));
      } catch (error) {
        if (error instanceof FirecrawlApiError) throw error;
        throw new FirecrawlApiError(
          'FIRECRAWL_INVALID_RESPONSE',
          'Firecrawl returned an invalid response.',
          502,
        );
      }

      const parsed = scrapeResponseSchema.safeParse(payload);
      if (!parsed.success) {
        throw new FirecrawlApiError(
          'FIRECRAWL_INVALID_RESPONSE',
          'Firecrawl returned a response with an unexpected format.',
          502,
        );
      }
      if (!parsed.data.success || !parsed.data.data || parsed.data.data.markdown === undefined) {
        throw new FirecrawlApiError(
          'FIRECRAWL_SCRAPE_FAILED',
          safeErrorMessage(parsed.data.error) ?? 'Firecrawl could not scrape this website.',
          502,
        );
      }
      return { payload, parsed: parsed.data as ScrapeData };
    } finally {
      clearTimeout(timeout);
    }
  }
}
