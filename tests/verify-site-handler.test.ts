import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OutboundError, type VerifiedTextResponse } from '../supabase/functions/_shared/outbound.ts';
import { type AuthResult, handleVerifySite, type VerifySiteDeps } from '../supabase/functions/verify-site/handler.ts';
import { DnsLookupError } from '../supabase/functions/verify-site/ownership-check.ts';
import type {
  ChallengeRow,
  DbError,
  ProjectRow,
  VerificationStore,
} from '../supabase/functions/verify-site/store.ts';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const TOKEN = 'asimply-verification-0123456789abcdef0123456789abcdef';
const NOW = Date.parse('2026-11-29T10:00:00.000Z');

type State = {
  project: ProjectRow | null;
  role: string | null;
  challenge: ChallengeRow | null;
  rateLimitOk: boolean;
  completeError: DbError;
  failureError: DbError;
  readError: DbError;
};

function setup(overrides: Partial<State> = {}, auth: AuthResult = { ok: true, subject: 'user_owner' }) {
  const state: State = {
    project: {
      id: PROJECT_ID,
      organization_id: 'org-1',
      domain: 'example.com',
      normalized_url: 'https://example.com',
      verification_status: 'pending',
      verified_at: null,
    },
    role: 'owner',
    challenge: {
      id: 'challenge-1',
      project_id: PROJECT_ID,
      method: 'html_meta',
      status: 'pending',
      token: TOKEN,
      attempts: 0,
      expires_at: '2026-11-30T10:00:00.000Z',
      created_at: '2026-11-29T09:00:00.000Z',
    },
    rateLimitOk: true,
    completeError: null,
    failureError: null,
    readError: null,
    ...overrides,
  };
  const calls = { complete: 0, recordFailure: [] as string[], fetches: 0, memberLookups: [] as string[] };
  const logs: string[] = [];
  let html = `<html><head><meta name="asimply-site-verification" content="${TOKEN}"></head></html>`;
  let fetchError: Error | null = null;

  const store: VerificationStore = {
    consumeRateLimit: async () => ({ data: state.rateLimitOk, error: null }),
    loadProject: async () => ({ data: state.project, error: state.readError }),
    loadMemberRole: async (_org, subject) => {
      calls.memberLookups.push(subject);
      return { data: state.role, error: null };
    },
    loadLatestChallenge: async () => ({ data: state.challenge, error: null }),
    recordFailure: async (_action, reason) => {
      calls.recordFailure.push(reason);
      return { error: state.failureError };
    },
    complete: async () => {
      calls.complete += 1;
      const challenge = state.challenge;
      if (challenge && Date.parse(challenge.expires_at) <= NOW) {
        return { data: null, error: { code: 'P0002', message: 'Verification challenge expired' } };
      }
      if (state.completeError) return { data: null, error: state.completeError };
      return { data: { verified_at: '2026-11-29T10:00:01.000Z' }, error: null };
    },
  };

  const deps: VerifySiteDeps = {
    authenticate: async () => auth,
    parseProjectId: (body) =>
      typeof body === 'object' && body !== null && 'projectId' in body && body.projectId === PROJECT_ID
        ? PROJECT_ID
        : null,
    store,
    checks: {
      fetchText: async (url): Promise<VerifiedTextResponse> => {
        calls.fetches += 1;
        if (fetchError) throw fetchError;
        return { status: 200, finalUrl: url, contentType: 'text/html; charset=utf-8', text: html };
      },
      resolveTxt: async () => [TOKEN],
    },
    logSink: (line) => logs.push(line),
    now: () => NOW,
  };

  return {
    state,
    calls,
    logs,
    deps,
    setHtml: (value: string) => { html = value; },
    setFetchError: (error: Error) => { fetchError = error; },
    send: async (body: unknown = { projectId: PROJECT_ID }, headers: Record<string, string> = {}) => {
      const response = await handleVerifySite(new Request('https://fn.local/verify-site', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer eyJhbGciOi.payload.sig', ...headers },
        body: JSON.stringify(body),
      }), deps);
      return { status: response.status, body: await response.json() as Record<string, unknown> };
    },
  };
}

test('verifies a valid meta tag and persists the result', async () => {
  const harness = setup();
  const { status, body } = await harness.send();

  assert.equal(status, 200);
  assert.equal(body.success, true);
  assert.equal(body.verified, true);
  assert.equal(body.status, 'verified');
  assert.equal(body.method, 'html_meta');
  assert.equal(body.projectId, PROJECT_ID);
  assert.equal(typeof body.requestId, 'string');
  assert.equal(harness.calls.complete, 1);
});

test('returns 422 META_TAG_NOT_FOUND, not 500, when the tag is missing, and records the attempt', async () => {
  const harness = setup();
  harness.setHtml('<html><head><title>No tag</title></head></html>');
  const { status, body } = await harness.send();

  assert.equal(status, 422);
  assert.equal(body.code, 'META_TAG_NOT_FOUND');
  assert.equal(body.verified, false);
  assert.equal(harness.calls.recordFailure.length, 1);
  assert.equal(harness.calls.complete, 0);
});

test('returns VERIFICATION_TOKEN_MISMATCH for a stale token', async () => {
  const harness = setup();
  harness.setHtml('<head><meta name="asimply-site-verification" content="asimply-verification-stale"></head>');
  const { status, body } = await harness.send();

  assert.equal(status, 422);
  assert.equal(body.code, 'VERIFICATION_TOKEN_MISMATCH');
  assert.equal(harness.calls.complete, 0);
});

test('does not accept a token that appears only inside a script', async () => {
  const harness = setup();
  harness.setHtml(`<head><script>const t = "${TOKEN}";</script></head>`);
  const { body } = await harness.send();

  assert.equal(body.code, 'META_TAG_NOT_FOUND');
  assert.equal(harness.calls.complete, 0);
});

test('rejects missing and invalid authentication with 401', async () => {
  const harness = setup({}, { ok: false, reason: 'unauthenticated' });
  const { status, body } = await harness.send();

  assert.equal(status, 401);
  assert.equal(body.code, 'UNAUTHENTICATED');
  assert.equal(harness.calls.fetches, 0);
});

test('reports a missing Clerk configuration as a server error, not a 401', async () => {
  const harness = setup({}, { ok: false, reason: 'misconfigured' });
  const { status, body } = await harness.send();

  assert.equal(status, 500);
  assert.equal(body.code, 'INTERNAL_ERROR');
});

test('rejects an invalid request body with 400', async () => {
  const { status, body } = await setup().send({ projectId: 'not-a-uuid' });

  assert.equal(status, 400);
  assert.equal(body.code, 'INVALID_REQUEST');
});

test('hides projects of other organizations behind PROJECT_NOT_FOUND', async () => {
  const harness = setup({ role: null }, { ok: true, subject: 'user_other_org' });
  const { status, body } = await harness.send();

  assert.equal(status, 404);
  assert.equal(body.code, 'PROJECT_NOT_FOUND');
  assert.deepEqual(harness.calls.memberLookups, ['user_other_org']);
  assert.equal(harness.calls.fetches, 0);
  assert.equal(harness.calls.complete, 0);
});

test('forbids organization members without owner or admin role', async () => {
  for (const role of ['editor', 'viewer']) {
    const harness = setup({ role });
    const { status, body } = await harness.send();

    assert.equal(status, 403, role);
    assert.equal(body.code, 'FORBIDDEN');
    assert.equal(harness.calls.fetches, 0);
  }
});

test('returns PROJECT_NOT_FOUND for an unknown project', async () => {
  const { status, body } = await setup({ project: null }).send();

  assert.equal(status, 404);
  assert.equal(body.code, 'PROJECT_NOT_FOUND');
});

test('returns CHALLENGE_NOT_FOUND when no challenge exists', async () => {
  const { status, body } = await setup({ challenge: null }).send();

  assert.equal(status, 404);
  assert.equal(body.code, 'CHALLENGE_NOT_FOUND');
});

test('returns 410 CHALLENGE_EXPIRED without fetching the website', async () => {
  const harness = setup();
  harness.state.challenge = { ...harness.state.challenge!, expires_at: '2026-11-29T09:59:59.000Z' };
  const { status, body } = await harness.send();

  assert.equal(status, 410);
  assert.equal(body.code, 'CHALLENGE_EXPIRED');
  assert.equal(harness.calls.fetches, 0);
});

test('maps a challenge replaced during the request to 409 CHALLENGE_SUPERSEDED', async () => {
  const harness = setup({
    completeError: { code: 'AS001', message: 'Verification challenge was superseded by a newer challenge' },
  });
  const { status, body } = await harness.send();

  assert.equal(status, 409);
  assert.equal(body.code, 'CHALLENGE_SUPERSEDED');
  assert.equal(body.verified, false);
});

test('reports a failed database update honestly instead of claiming success', async () => {
  const harness = setup({ completeError: { code: '08006', message: 'connection failure' } });
  const { status, body } = await harness.send();

  assert.equal(status, 503);
  assert.equal(body.code, 'DATABASE_UPDATE_FAILED');
  assert.equal(body.verified, false);
});

test('reports a failure to record a failed attempt as DATABASE_UPDATE_FAILED', async () => {
  const harness = setup({ failureError: { code: '08006', message: 'connection failure' } });
  harness.setHtml('<head></head>');
  const { status, body } = await harness.send();

  assert.equal(status, 503);
  assert.equal(body.code, 'DATABASE_UPDATE_FAILED');
});

test('reports a database read failure as 503', async () => {
  const { status, body } = await setup({ readError: { code: '08006', message: 'down' } }).send();

  assert.equal(status, 503);
  assert.equal(body.code, 'DATABASE_UNAVAILABLE');
});

test('answers a repeated request for a verified project idempotently without refetching', async () => {
  const harness = setup();
  harness.state.challenge = { ...harness.state.challenge!, status: 'verified' };
  harness.state.project = {
    ...harness.state.project!,
    verification_status: 'verified',
    verified_at: '2026-11-29T09:30:00.000Z',
  };
  const { status, body } = await harness.send();

  assert.equal(status, 200);
  assert.equal(body.verified, true);
  assert.equal(body.verifiedAt, '2026-11-29T09:30:00.000Z');
  assert.equal(harness.calls.fetches, 0);
  assert.equal(harness.calls.complete, 0);
});

test('maps website timeouts and unreachable sites to 422 with stable codes', async () => {
  for (const [outboundCode, expected] of [
    ['WEBSITE_TIMEOUT', 'WEBSITE_TIMEOUT'],
    ['DNS_RESOLUTION_FAILED', 'WEBSITE_UNREACHABLE'],
    ['UNSAFE_DESTINATION', 'INVALID_WEBSITE_URL'],
    ['RESPONSE_TOO_LARGE', 'INVALID_WEBSITE_RESPONSE'],
    ['RESPONSE_READ_FAILED', 'INVALID_WEBSITE_RESPONSE'],
  ] as const) {
    const harness = setup();
    harness.setFetchError(new OutboundError(outboundCode, 'Website problem'));
    const { status, body } = await harness.send();

    assert.equal(status, 422, outboundCode);
    assert.equal(body.code, expected);
    assert.equal(harness.calls.recordFailure.length, 1);
  }
});

test('rejects a stored URL whose host does not match the project domain', async () => {
  const harness = setup();
  harness.state.project = { ...harness.state.project!, normalized_url: 'https://evil.example' };
  const { status, body } = await harness.send();

  assert.equal(status, 422);
  assert.equal(body.code, 'INVALID_WEBSITE_URL');
  assert.equal(harness.calls.fetches, 0);
});

test('rejects a non-HTML homepage response', async () => {
  const harness = setup();
  harness.deps.checks.fetchText = async (url) => ({
    status: 200, finalUrl: url, contentType: 'application/json', text: `{"t":"${TOKEN}"}`,
  });
  const { body } = await harness.send();

  assert.equal(body.code, 'INVALID_WEBSITE_RESPONSE');
});

test('verifies DNS TXT challenges and reports missing records and lookup failures', async () => {
  const dnsChallenge = (harness: ReturnType<typeof setup>) => {
    harness.state.challenge = { ...harness.state.challenge!, method: 'dns_txt' };
  };

  const found = setup();
  dnsChallenge(found);
  found.deps.checks.resolveTxt = async (name) => {
    assert.equal(name, '_asimply-verify.example.com');
    return ['v=spf1 -all', TOKEN];
  };
  assert.equal((await found.send()).status, 200);
  assert.equal(found.calls.fetches, 0);

  const missing = setup();
  dnsChallenge(missing);
  missing.deps.checks.resolveTxt = async () => ['other'];
  assert.equal((await missing.send()).body.code, 'DNS_RECORD_NOT_FOUND');

  const broken = setup();
  dnsChallenge(broken);
  broken.deps.checks.resolveTxt = async () => {
    throw new DnsLookupError('SERVFAIL');
  };
  assert.equal((await broken.send()).body.code, 'DNS_LOOKUP_FAILED');
});

test('returns 429 when the rate limit is exhausted', async () => {
  const { status, body } = await setup({ rateLimitOk: false }).send();

  assert.equal(status, 429);
  assert.equal(body.code, 'RATE_LIMITED');
});

test('turns an unexpected exception into a generic 500 and logs it without secrets', async () => {
  const harness = setup();
  harness.setFetchError(new Error(`Bad resource ID while reading ${TOKEN}`));
  const { status, body } = await harness.send();

  assert.equal(status, 500);
  assert.equal(body.code, 'INTERNAL_ERROR');
  assert.doesNotMatch(String(body.error), /Bad resource/);
  const failure = harness.logs.map((line) => JSON.parse(line)).find((entry) => entry.event === 'verification.failed');
  assert.equal(failure.stage, 'ownership_check');
  assert.equal(failure.exception_name, 'Error');
  assert.match(failure.exception_message, /Bad resource ID/);
  assert.equal(typeof failure.duration_ms, 'number');
  const allLogs = harness.logs.join('\n');
  assert.doesNotMatch(allLogs, new RegExp(TOKEN));
  assert.doesNotMatch(allLogs, /eyJhbGciOi/);
});
