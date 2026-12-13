import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchVerifiedRequest, isPrivateLanAddress, OutboundError, type OutboundTransport } from '../supabase/functions/_shared/outbound.ts';

// fetchVerifiedRequest (M6): the authenticated request used for the WordPress connector.

type Fake = { response?: string; hang?: boolean; connectError?: boolean };

function transport(fake: Fake, addresses: string[] = ['93.184.216.34']) {
  const written: string[] = [];
  let connects = 0;
  const t: OutboundTransport = {
    resolveAddresses: async () => addresses,
    runtime: {
      connect: async () => {
        connects += 1;
        if (fake.connectError) throw new Error('connection refused');
        let sent = false;
        return {
          readable: new ReadableStream<Uint8Array>({
            pull(controller) {
              if (fake.hang) return new Promise<void>(() => undefined);
              if (!sent) {
                sent = true;
                controller.enqueue(new TextEncoder().encode(fake.response ?? ''));
                return;
              }
              controller.close();
            },
          }),
          writable: new WritableStream<Uint8Array>({ write(chunk) { written.push(new TextDecoder().decode(chunk)); } }),
          close: () => undefined,
        };
      },
      startTls: async (conn) => conn,
    },
  };
  return { t, written, connects: () => connects };
}

const OK = 'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 11\r\n\r\n{"ok":true}';
const base = { method: 'POST' as const, authorization: 'Basic dXNlcjpwYXNz', pathPrefix: '/wp-json/asimply/v1/' };

test('sends POST with the JSON body, Authorization and Content-Type, and returns the response', async () => {
  const fake = transport({ response: OK });
  const response = await fetchVerifiedRequest('https://example.com/wp-json/asimply/v1/seo', { ...base, json: '{"a":1}', transport: fake.t });
  assert.equal(response.status, 200);
  const request = fake.written.join('');
  assert.match(request, /^POST \/wp-json\/asimply\/v1\/seo HTTP\/1\.1\r\n/);
  assert.match(request, /\r\nAuthorization: Basic dXNlcjpwYXNz\r\n/);
  assert.match(request, /\r\nContent-Type: application\/json; charset=utf-8\r\n/);
  assert.match(request, /\r\nContent-Length: 7\r\n\r\n\{"a":1\}$/);
});

test('refuses a path outside the allowed prefix, including dot segments, before connecting', async () => {
  for (const url of ['https://example.com/wp-json/wp/v2/users', 'https://example.com/wp-json/asimply/v1/../../wp/v2/users',
    'https://example.com/wp-json/asimply/v1%2f..%2f..%2fwp/v2/users']) {
    const fake = transport({ response: OK });
    await assert.rejects(fetchVerifiedRequest(url, { ...base, transport: fake.t }), (error: unknown) =>
      error instanceof OutboundError && error.code === 'REQUEST_REFUSED' && error.requestSent === false);
    assert.equal(fake.connects(), 0);
  }
});

test('refuses header injection through the authorization value, and oversized bodies', async () => {
  const fake = transport({ response: OK });
  await assert.rejects(fetchVerifiedRequest('https://example.com/wp-json/asimply/v1/status',
    { ...base, method: 'GET', authorization: 'Basic x\r\nX-Evil: 1', transport: fake.t }), /authorization header is invalid/);
  await assert.rejects(fetchVerifiedRequest('https://example.com/wp-json/asimply/v1/seo',
    { ...base, json: 'x'.repeat(17_000), transport: fake.t }), /too large/);
  await assert.rejects(fetchVerifiedRequest('https://example.com/wp-json/asimply/v1/seo',
    { ...base, method: 'GET', json: '{}', transport: fake.t }), /Only POST/);
  assert.equal(fake.connects(), 0);
});

test('never follows a redirect: the 3xx is returned to the caller with one connection only', async () => {
  const fake = transport({ response: 'HTTP/1.1 301 Moved\r\nLocation: https://evil.example/\r\nContent-Length: 0\r\n\r\n' });
  const response = await fetchVerifiedRequest('https://example.com/wp-json/asimply/v1/status', { ...base, method: 'GET', transport: fake.t });
  assert.equal(response.status, 301);
  assert.equal(fake.connects(), 1);
});

test('requestSent is false when nothing can have reached the server, true after the request was written', async () => {
  await assert.rejects(fetchVerifiedRequest('https://example.com/wp-json/asimply/v1/seo', { ...base, transport: transport({ connectError: true }).t }),
    (error: unknown) => error instanceof OutboundError && error.code === 'WEBSITE_UNREACHABLE' && error.requestSent === false);
  await assert.rejects(fetchVerifiedRequest('https://example.com/wp-json/asimply/v1/seo', { ...base, timeoutMs: 50, transport: transport({ hang: true }).t }),
    (error: unknown) => error instanceof OutboundError && error.code === 'WEBSITE_TIMEOUT' && error.requestSent === true);
});

test('private addresses are refused unless the local test switch allows them; metadata addresses never are', async () => {
  await assert.rejects(fetchVerifiedRequest('http://yoast.wp.test/wp-json/asimply/v1/status', { ...base, method: 'GET',
    transport: transport({ response: OK }, ['172.18.0.5']).t }), (error: unknown) => error instanceof OutboundError && error.code === 'UNSAFE_DESTINATION');
  const allowed = await fetchVerifiedRequest('http://yoast.wp.test/wp-json/asimply/v1/status', { ...base, method: 'GET', allowPrivateAddresses: true,
    transport: transport({ response: OK }, ['172.18.0.5']).t });
  assert.equal(allowed.status, 200);
  await assert.rejects(fetchVerifiedRequest('http://meta.test/wp-json/asimply/v1/status', { ...base, method: 'GET', allowPrivateAddresses: true,
    transport: transport({ response: OK }, ['169.254.169.254']).t }), (error: unknown) => error instanceof OutboundError && error.code === 'UNSAFE_DESTINATION');
  assert.equal(isPrivateLanAddress('10.1.2.3'), true);
  assert.equal(isPrivateLanAddress('172.31.255.1'), true);
  assert.equal(isPrivateLanAddress('172.32.0.1'), false);
  assert.equal(isPrivateLanAddress('169.254.169.254'), false);
  assert.equal(isPrivateLanAddress('::1'), false);
});
