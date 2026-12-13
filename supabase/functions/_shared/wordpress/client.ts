// Client for the Asimply Connector plugin (wordpress/asimply-connector, routes under /wp-json/asimply/v1/). Every
// request is authenticated with the dedicated user's Application Password and goes through an injected transport
// (fetchVerifiedRequest in production: pinned, validated, no redirects). Every answer is validated with zod; the
// credentials never appear in a result or an error.
import { z } from 'zod';

export const CONNECTOR_PATH = '/wp-json/asimply/v1/';

export type WpTransportResponse = { status: number; body: Uint8Array };
export type WpTransport = (url: string, request: { method: 'GET' | 'POST'; authorization: string; json?: string }) => Promise<WpTransportResponse>;

export type WpErrorCode =
  | 'WP_AUTH' | 'WP_FORBIDDEN' | 'WP_CONNECTOR_MISSING' | 'WP_UNREACHABLE' | 'WP_TIMEOUT' | 'WP_REDIRECT' | 'WP_INVALID_RESPONSE'
  | 'WP_NOT_FOUND' | 'WP_UNSUPPORTED' | 'WP_CHANGED' | 'WP_LOCKED' | 'WP_HTTP' | 'WP_UNSAFE_DESTINATION';

/** requestSent: a request byte may have reached WordPress, so a write may have happened (uncertain, never "failed"). */
export type WpError = { code: WpErrorCode; message: string; httpStatus: number | null; requestSent: boolean; currentHash?: string };
export type WpResult<T> = { ok: true; value: T } | { ok: false; error: WpError };

/** A transport failure, classified by the transport adapter (index files map OutboundError to this). */
export class WpTransportError extends Error {
  constructor(readonly code: 'WP_UNREACHABLE' | 'WP_TIMEOUT' | 'WP_UNSAFE_DESTINATION' | 'WP_INVALID_RESPONSE', message: string,
    readonly requestSent: boolean) {
    super(message);
    this.name = 'WpTransportError';
  }
}

const hash = z.string().regex(/^[0-9a-f]{64}$/);
const objectSchema = z.object({ type: z.enum(['post', 'page']), id: z.number().int().positive() });
export type WpObject = z.infer<typeof objectSchema>;
const version = z.string().max(40);

export const statusSchema = z.object({
  connector_version: version,
  wp_version: version,
  home_url: z.string().max(2048),
  seo_plugin: z.enum(['yoast', 'rank_math', 'none', 'both']),
  seo_plugin_version: version.nullable(),
  /** false: the plugin prints no tags on public pages (Rank Math before its setup wizard), so changes cannot take effect. */
  seo_plugin_output: z.boolean().nullable().optional(),
  user: z.object({
    id: z.number().int().positive(),
    roles: z.array(z.string().max(60)).max(20),
    capabilities: z.object({ edit_posts: z.boolean(), edit_pages: z.boolean(), edit_others_posts: z.boolean(), edit_others_pages: z.boolean(),
      edit_published_posts: z.boolean(), edit_published_pages: z.boolean(), manage_options: z.boolean() }),
  }),
});
export type ConnectorStatus = z.infer<typeof statusSchema>;

const resolveSchema = z.object({ object: objectSchema.nullable(), reason: z.string().max(300).nullable().optional() });
const seoSchema = z.object({ object: objectSchema, field: z.enum(['title', 'description']), value: z.string().max(4000), hash });
export type SeoValue = z.infer<typeof seoSchema>;
const writeSchema = z.object({ result: z.literal('applied'), hash, previous_hash: hash, replayed: z.boolean() });
export type WriteResult = z.infer<typeof writeSchema>;
const wpErrorSchema = z.object({ code: z.string().max(100), message: z.string().max(1000).optional(),
  data: z.object({ status: z.number().optional(), current_hash: hash.optional() }).passthrough().nullable().optional() });

const MESSAGES: Record<WpErrorCode, string> = {
  WP_AUTH: 'WordPress did not accept the username and Application Password.',
  WP_FORBIDDEN: 'The WordPress user is not allowed to do this.',
  WP_CONNECTOR_MISSING: 'The Asimply Connector plugin did not answer. Install and activate it in WordPress.',
  WP_UNREACHABLE: 'The WordPress site could not be reached.',
  WP_TIMEOUT: 'The WordPress site did not answer in time.',
  WP_REDIRECT: 'WordPress answered with a redirect. Asimply never follows redirects with credentials; check the site address and HTTPS settings.',
  WP_INVALID_RESPONSE: 'WordPress returned an answer Asimply could not read.',
  WP_NOT_FOUND: 'The post or page was not found in WordPress.',
  WP_UNSUPPORTED: 'The connector refused the request: this page, field or SEO plugin is not supported.',
  WP_CHANGED: 'The value changed in WordPress since the task was prepared.',
  WP_LOCKED: 'Another change to this field was in progress in WordPress.',
  WP_HTTP: 'WordPress answered with an unexpected error.',
  WP_UNSAFE_DESTINATION: 'The site address is not allowed.',
};

const fail = (code: WpErrorCode, httpStatus: number | null, requestSent: boolean, extra: Partial<WpError> = {}): WpResult<never> =>
  ({ ok: false, error: { code, message: MESSAGES[code], httpStatus, requestSent, ...extra } });

function parseJson(body: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    return undefined;
  }
}

function basicAuth(username: string, password: string): string {
  const bytes = new TextEncoder().encode(`${username}:${password.replace(/\s+/g, '')}`);
  return `Basic ${btoa(String.fromCharCode(...bytes))}`;
}

function errorFor(status: number, body: unknown, write: boolean): WpResult<never> {
  const parsed = wpErrorSchema.safeParse(body);
  const code = parsed.success ? parsed.data.code : '';
  if (status >= 300 && status < 400) return fail('WP_REDIRECT', status, write);
  if (status === 401) return fail('WP_AUTH', status, false);
  if (status === 404 && (code === 'rest_no_route' || !parsed.success)) return fail('WP_CONNECTOR_MISSING', status, false);
  if (status === 404) return fail('WP_NOT_FOUND', status, false);
  if (status === 403) return fail('WP_FORBIDDEN', status, false);
  if (status === 409 && code === 'asimply_changed') {
    return fail('WP_CHANGED', status, false, parsed.success && parsed.data.data?.current_hash ? { currentHash: parsed.data.data.current_hash } : {});
  }
  if (status === 423) return fail('WP_LOCKED', status, false);
  if (status === 400 || status === 422) return fail('WP_UNSUPPORTED', status, false);
  // A server error after a write request may come after the value was saved: uncertain, not failed.
  return fail('WP_HTTP', status, write && status >= 500);
}

export type WpCredentials = { siteUrl: string; username: string; password: string };

export function createConnectorClient(transport: WpTransport, credentials: WpCredentials) {
  const authorization = basicAuth(credentials.username, credentials.password);
  const base = new URL(CONNECTOR_PATH, credentials.siteUrl);

  async function call<T>(route: string, schema: z.ZodType<T>, method: 'GET' | 'POST' = 'GET', payload?: Record<string, unknown>): Promise<WpResult<T>> {
    const write = method === 'POST';
    let response: WpTransportResponse;
    try {
      response = await transport(new URL(route, base).toString(), { method, authorization, ...(payload ? { json: JSON.stringify(payload) } : {}) });
    } catch (error) {
      if (error instanceof WpTransportError) return fail(error.code, null, write && error.requestSent);
      return fail('WP_UNREACHABLE', null, write);
    }
    const body = parseJson(response.body);
    if (response.status !== 200) return errorFor(response.status, body, write);
    const parsed = schema.safeParse(body);
    // A 200 that is not the connector's answer (for example a caching plugin's page) proves nothing about a write.
    return parsed.success ? { ok: true, value: parsed.data } : fail(write ? 'WP_INVALID_RESPONSE' : 'WP_CONNECTOR_MISSING', 200, write);
  }

  return {
    status: () => call('status', statusSchema),
    resolve: (pageUrl: string) => call(`resolve?url=${encodeURIComponent(pageUrl)}`, resolveSchema),
    readSeo: (object: WpObject, field: 'title' | 'description') => call(`seo?post=${object.id}&field=${field}`, seoSchema),
    writeSeo: (input: { object: WpObject; field: 'title' | 'description'; expectedHash: string; newValue: string; operationKey: string }) =>
      call('seo', writeSchema, 'POST', { post: input.object.id, post_type: input.object.type, field: input.field, expected_hash: input.expectedHash,
        new_value: input.newValue, operation_key: input.operationKey }),
  };
}
export type ConnectorClient = ReturnType<typeof createConnectorClient>;
