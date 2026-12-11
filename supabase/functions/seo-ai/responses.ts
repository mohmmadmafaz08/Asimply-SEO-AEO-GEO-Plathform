// JSON responses of the seo-ai function and the mapping of provider and database errors to stable API errors.
import { AiProviderError } from '../_shared/ai/provider.ts';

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

export const unavailable = (what: string) => failure(503, 'AI_STORE_FAILED', `Could not ${what}. Try again shortly.`);

const PROVIDER: Record<string, [number, string]> = {
  AI_TIMEOUT: [504, 'The AI provider did not answer in time. Try again.'],
  AI_PROVIDER_UNAVAILABLE: [503, 'The AI provider is temporarily unavailable. Try again shortly.'],
  AI_QUOTA_EXHAUSTED: [429, 'The AI provider\'s free-tier quota is used up for now. Try again later; no paid fallback is used.'],
  AI_PROVIDER_REJECTED: [502, 'The AI provider rejected the request.'],
  AI_AUTH_FAILED: [503, 'The AI provider did not accept the configured key.'],
  AI_BLOCKED_CONTENT: [422, 'The AI provider declined to answer this request.'],
  AI_EMPTY_RESPONSE: [502, 'The AI provider returned an empty answer.'],
  AI_OUTPUT_TRUNCATED: [502, 'The AI answer was cut off before it was complete.'],
  AI_INVALID_OUTPUT: [502, 'The AI answer did not match the required structure and was discarded.'],
};

export function providerFailure(code: string): Response {
  const [status, message] = PROVIDER[code] ?? [502, 'The AI request failed.'];
  return failure(status, code, message);
}

export function providerCode(error: unknown): string {
  return error instanceof AiProviderError ? error.code : 'AI_PROVIDER_UNAVAILABLE';
}

export function limitFailure(code: string | null | undefined): Response | null {
  if (code === 'AI001') return failure(429, 'AI_PROJECT_LIMIT', 'The daily AI request limit for this project has been reached.');
  if (code === 'AI002') return failure(429, 'AI_ORG_LIMIT', 'The daily AI request limit for this organization has been reached.');
  return null;
}
