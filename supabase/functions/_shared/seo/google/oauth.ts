// Google OAuth 2.0 for web server applications (authorization code flow), separate from Clerk sign-in. The client
// secret authenticates the server; a random state (stored only as a hash) protects against CSRF and binds the flow
// to the user and project; PKCE (S256) is sent as well, so an intercepted code is useless without the verifier.
// Scope: webmasters.readonly only. access_type=offline and prompt=consent so Google returns a refresh token.
import { z } from 'zod';
import { type GoogleConfig, GSC_SCOPE } from './config.ts';
import { GoogleApiError, googleRequest, type HttpDeps } from './http.ts';

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomToken(bytes = 32): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function sha256Bytes(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}

export async function pkceChallenge(verifier: string): Promise<string> {
  return base64Url(await sha256Bytes(verifier));
}

export async function authorizationUrl(config: GoogleConfig, state: string, verifier: string): Promise<string> {
  const url = new URL(config.endpoints.authorize);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: GSC_SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'false',
    state,
    code_challenge: await pkceChallenge(verifier),
    code_challenge_method: 'S256',
  }).toString();
  return url.toString();
}

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive().optional(),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().optional(),
  token_type: z.string().optional(),
});

export type TokenResponse = z.infer<typeof tokenResponseSchema>;

function parseTokens(body: unknown): TokenResponse {
  const parsed = tokenResponseSchema.safeParse(body);
  if (!parsed.success) throw new GoogleApiError('GOOGLE_INVALID_RESPONSE', 'Google returned an invalid token response.');
  return parsed.data;
}

const FORM = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };

/** Exchanges an authorization code (never retried: a code is single use). */
export async function exchangeCode(deps: HttpDeps, config: GoogleConfig, code: string, verifier: string, redirectUri: string) {
  const body = await googleRequest(deps, config.endpoints.token, {
    method: 'POST',
    headers: FORM,
    body: new URLSearchParams({
      code,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      code_verifier: verifier,
    }).toString(),
  });
  return parseTokens(body);
}

/** A fresh access token from the stored refresh token (invalid_grant -> GOOGLE_AUTH_REVOKED). */
export async function refreshAccessToken(deps: HttpDeps, config: GoogleConfig, refreshToken: string): Promise<string> {
  const body = await googleRequest(deps, config.endpoints.token, {
    method: 'POST',
    headers: FORM,
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }).toString(),
  });
  return parseTokens(body).access_token;
}

/** Best effort: revokes the refresh token at Google. Failures are reported, never thrown. */
export async function revokeToken(deps: HttpDeps, config: GoogleConfig, token: string): Promise<boolean> {
  try {
    await googleRequest(deps, config.endpoints.revoke, { method: 'POST', headers: FORM, body: new URLSearchParams({ token }).toString() });
    return true;
  } catch {
    return false;
  }
}

/** The scopes Google granted include read access to Search Console. */
export function grantedSearchConsole(scope: string | undefined): boolean {
  const scopes = (scope ?? '').split(/\s+/);
  return scopes.includes(GSC_SCOPE) || scopes.includes('https://www.googleapis.com/auth/webmasters');
}
