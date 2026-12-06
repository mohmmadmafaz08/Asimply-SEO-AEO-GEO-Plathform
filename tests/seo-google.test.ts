import assert from 'node:assert/strict';
import { test } from 'node:test';
import { googleConfig, googleEndpoints, GSC_SCOPE, validRedirectUri } from '../supabase/functions/_shared/seo/google/config.ts';
import { classifyGoogleError, GOOGLE_LIMITS, GoogleApiError, googleRead, googleRequest } from '../supabase/functions/_shared/seo/google/http.ts';
import { authorizationUrl, exchangeCode, grantedSearchConsole, pkceChallenge, randomToken, refreshAccessToken,
  revokeToken } from '../supabase/functions/_shared/seo/google/oauth.ts';
import { decryptToken, encryptToken, fromPgBytea, importTokenKey, tokenContext, toPgBytea,
  TokenCryptoError } from '../supabase/functions/_shared/seo/token-crypto.ts';

const KEY = Buffer.alloc(32, 7).toString('base64');
const env = (values: Record<string, string>) => (name: string) => values[name];
const BASE_ENV = { GOOGLE_OAUTH_CLIENT_ID: 'client-id', GOOGLE_OAUTH_CLIENT_SECRET: 'client-secret',
  GOOGLE_OAUTH_REDIRECT_URI: 'http://localhost:3000/app/integrations/google/callback', INTEGRATION_ENCRYPTION_KEY: KEY };

type Answer = { status?: number; body?: unknown; text?: string } | Error;
function fakeHttp(answers: Answer[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const sleeps: number[] = [];
  return {
    calls, sleeps,
    deps: {
      fetch: (async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        const answer = answers.shift() ?? { status: 500, body: {} };
        if (answer instanceof Error) throw answer;
        return new Response(answer.text ?? JSON.stringify(answer.body ?? {}), { status: answer.status ?? 200 });
      }) as unknown as typeof fetch,
      sleep: async (ms: number) => { sleeps.push(ms); },
    },
  };
}

test('token crypto: round trip, unique nonces, binding to the connection', async () => {
  const key = await importTokenKey(KEY);
  const context = tokenContext('conn-1', 'project-1');
  const first = await encryptToken(key, 'refresh-token-value', context);
  const second = await encryptToken(key, 'refresh-token-value', context);
  assert.equal(first.nonce.length, 12);
  assert.notDeepEqual(first.nonce, second.nonce);
  assert.notDeepEqual(first.ciphertext, second.ciphertext);
  assert.ok(!Buffer.from(first.ciphertext).toString('utf8').includes('refresh-token-value'));
  assert.equal(await decryptToken(key, first, context), 'refresh-token-value');
  await assert.rejects(decryptToken(key, first, tokenContext('conn-2', 'project-1')), TokenCryptoError);
  await assert.rejects(decryptToken(await importTokenKey(Buffer.alloc(32, 9).toString('base64')), first, context), TokenCryptoError);
  await assert.rejects(decryptToken(key, { ...first, keyVersion: 2 }, context), TokenCryptoError);
});

test('token crypto: keys must be 32 bytes; bytea conversion round trips', async () => {
  await assert.rejects(importTokenKey(undefined), (error: TokenCryptoError) => error.code === 'ENCRYPTION_NOT_CONFIGURED');
  await assert.rejects(importTokenKey(Buffer.alloc(16).toString('base64')), TokenCryptoError);
  await assert.rejects(importTokenKey('not base64 !!'), TokenCryptoError);
  const bytes = new Uint8Array([0, 1, 254, 255]);
  assert.equal(toPgBytea(bytes), '\\x0001feff');
  assert.deepEqual(fromPgBytea(toPgBytea(bytes)), bytes);
  assert.throws(() => fromPgBytea('\\xzz'), TokenCryptoError);
});

test('config: all four settings required; redirect URI must be https or local http', () => {
  assert.ok(googleConfig(env(BASE_ENV)));
  for (const name of Object.keys(BASE_ENV)) assert.equal(googleConfig(env({ ...BASE_ENV, [name]: '' })), null, name);
  assert.equal(googleConfig(env({ ...BASE_ENV, GOOGLE_OAUTH_REDIRECT_URI: 'http://example.com/callback' })), null);
  assert.ok(validRedirectUri('https://app.example.com/app/integrations/google/callback'));
  assert.ok(!validRedirectUri('https://app.example.com/callback?next=/x'));
  assert.ok(!validRedirectUri('https://user:pass@app.example.com/callback'));
  assert.ok(!validRedirectUri('javascript:alert(1)'));
});

test('config: endpoint overrides apply only when both Supabase and the override are local', () => {
  assert.equal(googleEndpoints(env({})).token, 'https://oauth2.googleapis.com/token');
  const local = googleEndpoints(env({ SUPABASE_URL: 'http://kong:8000', GOOGLE_OAUTH_BASE_URL: 'http://host.docker.internal:9999/',
    GOOGLE_API_BASE_URL: 'http://host.docker.internal:9999' }));
  assert.equal(local.token, 'http://host.docker.internal:9999/token');
  assert.equal(local.api, 'http://host.docker.internal:9999/webmasters/v3');
  const hosted = googleEndpoints(env({ SUPABASE_URL: 'https://abc.supabase.co', GOOGLE_OAUTH_BASE_URL: 'http://localhost:9999' }));
  assert.equal(hosted.token, 'https://oauth2.googleapis.com/token');
  const remote = googleEndpoints(env({ SUPABASE_URL: 'http://kong:8000', GOOGLE_OAUTH_BASE_URL: 'https://evil.example' }));
  assert.equal(remote.token, 'https://oauth2.googleapis.com/token');
});

test('authorization URL: read-only scope, offline access, state and S256 PKCE', async () => {
  const config = googleConfig(env(BASE_ENV))!;
  const verifier = randomToken(48);
  assert.match(verifier, /^[A-Za-z0-9_-]{64}$/);
  const url = new URL(await authorizationUrl(config, 'state-value', verifier));
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  const params = url.searchParams;
  assert.equal(params.get('scope'), GSC_SCOPE);
  assert.equal(params.get('access_type'), 'offline');
  assert.equal(params.get('prompt'), 'consent');
  assert.equal(params.get('state'), 'state-value');
  assert.equal(params.get('redirect_uri'), BASE_ENV.GOOGLE_OAUTH_REDIRECT_URI);
  assert.equal(params.get('code_challenge_method'), 'S256');
  assert.equal(params.get('code_challenge'), await pkceChallenge(verifier));
  assert.ok(!url.toString().includes(verifier), 'the verifier never leaves the server');
  assert.ok(!url.toString().includes('client-secret'));
});

test('code exchange sends the verifier and secret once; failures are not retried', async () => {
  const config = googleConfig(env(BASE_ENV))!;
  const ok = fakeHttp([{ body: { access_token: 'at', refresh_token: 'rt', scope: GSC_SCOPE, expires_in: 3600 } }]);
  const tokens = await exchangeCode(ok.deps, config, 'code-123', 'verifier-xyz', config.redirectUri);
  assert.equal(tokens.refresh_token, 'rt');
  const form = new URLSearchParams(String(ok.calls[0].init.body));
  assert.equal(form.get('grant_type'), 'authorization_code');
  assert.equal(form.get('code_verifier'), 'verifier-xyz');
  assert.equal(form.get('client_secret'), 'client-secret');
  assert.equal(ok.calls[0].init.redirect, 'error');
  const failing = fakeHttp([{ status: 503, body: {} }, { body: { access_token: 'x' } }]);
  await assert.rejects(exchangeCode(failing.deps, config, 'code', 'v', config.redirectUri), GoogleApiError);
  assert.equal(failing.calls.length, 1);
  const invalid = fakeHttp([{ body: { token_type: 'Bearer' } }]);
  await assert.rejects(exchangeCode(invalid.deps, config, 'code', 'v', config.redirectUri),
    (error: GoogleApiError) => error.code === 'GOOGLE_INVALID_RESPONSE');
});

test('refresh: invalid_grant means revoked; revoke is best effort; scopes checked', async () => {
  const config = googleConfig(env(BASE_ENV))!;
  const revoked = fakeHttp([{ status: 400, body: { error: 'invalid_grant' } }]);
  await assert.rejects(refreshAccessToken(revoked.deps, config, 'rt'), (error: GoogleApiError) => error.code === 'GOOGLE_AUTH_REVOKED');
  assert.equal(await revokeToken(fakeHttp([new Error('down')]).deps, config, 'rt'), false);
  assert.equal(await revokeToken(fakeHttp([{ body: {} }]).deps, config, 'rt'), true);
  assert.ok(grantedSearchConsole(`openid ${GSC_SCOPE}`));
  assert.ok(grantedSearchConsole('https://www.googleapis.com/auth/webmasters'));
  assert.ok(!grantedSearchConsole('openid email'));
  assert.ok(!grantedSearchConsole(undefined));
});

test('error classification uses stable codes and never the provider text', () => {
  assert.equal(classifyGoogleError(400, { error: 'invalid_grant' }).code, 'GOOGLE_AUTH_REVOKED');
  assert.equal(classifyGoogleError(401, { error: 'invalid_client' }).code, 'GOOGLE_REQUEST_REJECTED');
  assert.equal(classifyGoogleError(401, {}).code, 'GOOGLE_AUTH_REVOKED');
  assert.equal(classifyGoogleError(403, { error: { errors: [{ reason: 'forbidden' }] } }).code, 'GOOGLE_PERMISSION_DENIED');
  assert.equal(classifyGoogleError(403, { error: { errors: [{ reason: 'quotaExceeded' }] } }).code, 'GSC_QUOTA_EXCEEDED');
  const quota = classifyGoogleError(429, {});
  assert.equal(quota.code, 'GSC_QUOTA_EXCEEDED');
  assert.ok(quota.retryable);
  assert.ok(classifyGoogleError(502, {}).retryable);
  const rejected = classifyGoogleError(400, { error: { message: 'secret detail token=abc' } });
  assert.ok(!rejected.message.includes('secret'));
});

test('reads retry 5xx and 429 with backoff, up to the attempt cap', async () => {
  const flaky = fakeHttp([{ status: 500 }, { status: 429 }, { body: { ok: true } }]);
  const result = await googleRead(flaky.deps, 'https://example.test', { method: 'GET' });
  assert.deepEqual(result, { body: { ok: true }, attempts: 3 });
  assert.deepEqual(flaky.sleeps, [...GOOGLE_LIMITS.backoffMs]);
  const down = fakeHttp([{ status: 500 }, { status: 500 }, { status: 500 }, { body: {} }]);
  await assert.rejects(googleRead(down.deps, 'https://example.test', { method: 'GET' }), GoogleApiError);
  assert.equal(down.calls.length, GOOGLE_LIMITS.maxAttempts);
  const denied = fakeHttp([{ status: 403, body: {} }, { body: {} }]);
  await assert.rejects(googleRead(denied.deps, 'https://example.test', { method: 'GET' }), GoogleApiError);
  assert.equal(denied.calls.length, 1);
  await assert.rejects(googleRequest(fakeHttp([{ text: 'not json' }]).deps, 'https://example.test', {}),
    (error: GoogleApiError) => error.code === 'GOOGLE_INVALID_RESPONSE');
});
