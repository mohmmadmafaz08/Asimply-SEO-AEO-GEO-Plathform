import { z } from 'npm:zod@4.6.7';
import { verifyClerkRequest } from '../_shared/clerk.ts';
import { FirecrawlApiError } from '../_shared/firecrawl-errors.ts';
import { FirecrawlClient } from '../_shared/firecrawl.ts';
import {
  PublicWebsiteUrlError,
  validatePublicWebsiteUrl,
} from '../_shared/public-website-url.ts';

const MAX_REQUEST_BYTES = 4_096;
const corsHeaders = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type, x-supabase-api-version',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-max-age': '86400',
  vary: 'Origin, Access-Control-Request-Headers',
};

const requestSchema = z.object({
  url: z.string().trim().min(1).max(2_048),
}).strict();

function failure(status: number, code: string, message: string, retryAfter?: string) {
  const headers = new Headers(corsHeaders);
  if (retryAfter && /^\d{1,6}$/.test(retryAfter.trim())) {
    headers.set('retry-after', retryAfter.trim());
  }
  return Response.json({
    success: false,
    error: { code, message },
  }, { status, headers });
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (request.method !== 'POST') {
    return failure(405, 'METHOD_NOT_ALLOWED', 'Only POST requests are supported.');
  }

  try {
    try {
      await verifyClerkRequest(request);
    } catch (error) {
      const configurationError =
        error instanceof Error && error.message === 'Clerk verification is not configured';
      return failure(
        configurationError ? 503 : 401,
        configurationError ? 'CLERK_NOT_CONFIGURED' : 'UNAUTHENTICATED',
        configurationError
          ? 'Clerk authentication is not configured for this function.'
          : 'A valid Clerk bearer token is required.',
      );
    }

    const contentLength = Number(request.headers.get('content-length') ?? 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
      return failure(413, 'REQUEST_TOO_LARGE', 'The request body is too large.');
    }

    let rawBody: string;
    try {
      rawBody = await request.text();
    } catch {
      return failure(400, 'INVALID_REQUEST', 'The request body could not be read.');
    }
    if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
      return failure(413, 'REQUEST_TOO_LARGE', 'The request body is too large.');
    }

    let body: unknown;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return failure(400, 'INVALID_REQUEST', 'The request body must be valid JSON.');
    }
    const parsedRequest = requestSchema.safeParse(body);
    if (!parsedRequest.success) {
      return failure(400, 'INVALID_REQUEST', 'Provide a valid website URL.');
    }

    let websiteUrl: string;
    try {
      websiteUrl = await validatePublicWebsiteUrl(parsedRequest.data.url);
    } catch (error) {
      if (error instanceof PublicWebsiteUrlError) {
        const status = error.code === 'dns_resolution_failed' ? 422 : 400;
        return failure(status, error.code.toUpperCase(), error.message);
      }
      throw error;
    }

    const apiKey = Deno.env.get('FIRECRAWL_API_KEY')?.trim();
    if (!apiKey) {
      return failure(
        503,
        'FIRECRAWL_NOT_CONFIGURED',
        'Firecrawl is not configured. Set the server-side FIRECRAWL_API_KEY secret.',
      );
    }

    const scraped = await new FirecrawlClient(apiKey).scrape(websiteUrl);
    if (scraped.finalUrl) {
      try {
        websiteUrl = await validatePublicWebsiteUrl(scraped.finalUrl);
      } catch {
        return failure(
          502,
          'FIRECRAWL_UNSAFE_REDIRECT',
          'Firecrawl reported a final URL that is not publicly accessible.',
        );
      }
    }

    return Response.json({
      success: true,
      websiteUrl,
      title: scraped.title,
      metaDescription: scraped.metaDescription,
      markdown: scraped.markdown,
      httpStatus: scraped.httpStatus,
    }, { headers: corsHeaders });
  } catch (error) {
    if (error instanceof FirecrawlApiError) {
      return failure(
        error.httpStatus,
        error.code,
        error.message,
        error.retryAfter,
      );
    }
    return failure(500, 'INTERNAL_ERROR', 'The Firecrawl test request failed.');
  }
});
