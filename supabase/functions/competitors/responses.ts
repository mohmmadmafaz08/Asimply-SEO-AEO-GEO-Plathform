// JSON responses of the competitors function and the mapping of database rules to stable API errors.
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

const RULES: Record<string, [number, string, string]> = {
  MS001: [403, 'INSUFFICIENT_PROJECT_PERMISSION', 'An owner, admin or editor role is required.'],
  P0002: [404, 'NOT_FOUND', 'This item no longer exists. Reload the page.'],
  CP001: [409, 'COMPETITOR_LIMIT', 'A project can have at most five competitors. Remove one first.'],
  CP002: [409, 'DUPLICATE', 'This competitor is already on your list.'],
  CP003: [400, 'OWN_DOMAIN', 'This is your own website, not a competitor.'],
  CP004: [409, 'WEBSITE_NOT_VERIFIED', 'Verify your own website before you analyse competitors.'],
  CP005: [409, 'NO_COMPETITORS', 'Add at least one competitor first.'],
  CP006: [429, 'ANALYSIS_RECENTLY_STARTED', 'An analysis was started less than a minute ago.'],
  CP007: [429, 'ANALYSIS_LIMIT', 'The analysis limit for the last 24 hours is used up (6 per project, 20 per organization).'],
  RC001: [409, 'TASK_EXISTS', 'A task already exists for this opportunity. Change it in the Action Plan.'],
  '22023': [400, 'INVALID_REQUEST', 'The values are not valid.'],
  '23514': [400, 'INVALID_REQUEST', 'The values are not valid.'],
};

export function databaseFailure(code: string | null | undefined, fallback: string): Response {
  const rule = code ? RULES[code] : undefined;
  return rule ? failure(...rule) : failure(503, 'COMPETITOR_STORE_FAILED', `${fallback} Try again shortly.`);
}
