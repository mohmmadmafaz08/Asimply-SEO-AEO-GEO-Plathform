// JSON responses of the wordpress function and the mapping of database and connector errors to stable API errors.
// Messages never contain credentials, page content or internal details.
import type { WpError } from '../_shared/wordpress/client.ts';

export const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type, x-supabase-api-version',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-max-age': '86400',
  vary: 'Origin, Access-Control-Request-Headers',
};

export function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return Response.json({ success: true, ...body }, { status, headers: CORS_HEADERS });
}

export function failure(status: number, code: string, message: string): Response {
  return Response.json({ success: false, error: { code, message } }, { status, headers: CORS_HEADERS });
}

export const unavailable = (what: string) => failure(503, 'WP_STORE_FAILED', `Could not ${what}. Try again shortly.`);

const DATABASE: Record<string, [number, string, string]> = {
  P0002: [404, 'NOT_FOUND', 'The task was not found in this project.'],
  TS001: [409, 'INVALID_TRANSITION', 'This change is not allowed in the task’s current state. Reload the task.'],
  WA001: [403, 'INSUFFICIENT_PROJECT_PERMISSION', 'Your role does not allow this action.'],
  WA002: [409, 'STALE_REVISION', 'The proposed value changed since you opened the task. Review the current value.'],
  WA003: [409, 'APPROVAL_INVALID', 'The approval no longer matches the task. Review and approve the value again.'],
  WA004: [429, 'WP_WRITE_LIMIT', 'The daily limit of changes for this site has been reached. Try again tomorrow.'],
  WA005: [429, 'WP_ROLLBACK_LIMIT', 'The daily limit of rollbacks for this site has been reached. Try again tomorrow.'],
  WA006: [409, 'WP_NOT_CONNECTED', 'WordPress is not connected with a supported SEO plugin.'],
  WA009: [400, 'NOT_EXECUTABLE', 'This task is not a WordPress change.'],
  WA010: [422, 'VALUE_REFUSED', 'The value is not allowed.'],
  '22023': [400, 'INVALID_REQUEST', 'The request is not valid.'],
};

export function databaseFailure(code: string | null, what: string): Response {
  const known = code ? DATABASE[code] : undefined;
  return known ? failure(known[0], known[1], known[2]) : unavailable(what);
}

export function connectorFailure(error: WpError): Response {
  const status = error.code === 'WP_AUTH' || error.code === 'WP_FORBIDDEN' ? 409 : error.code === 'WP_NOT_FOUND' ? 404
    : error.code === 'WP_TIMEOUT' ? 504 : 502;
  return failure(status, error.code, error.message);
}
