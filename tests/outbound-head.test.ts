import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchResponseHead, OutboundError, type OutboundTransport } from '../supabase/functions/_shared/outbound.ts';

// fetchResponseHead (M4.5b link checks): one request, no redirects followed, only the status line
// and headers are read, over the same pinned and validated connection as fetchVerified.

function transport(response: string, addresses: string[] = ['93.184.216.34']) {
  const written: string[] = [];
  const connected: string[] = [];
  const fake: OutboundTransport = {
    resolveAddresses: async () => addresses,
    runtime: {
      connect: async ({ hostname }) => {
        connected.push(hostname);
        let sent = false;
        return {
          readable: new ReadableStream<Uint8Array>({
            pull(controller) {
              if (!sent) {
                sent = true;
                controller.enqueue(new TextEncoder().encode(response));
                return undefined;
              }
              // Like a server still sending a large body: never ends on its own.
              return new Promise<void>(() => undefined);
            },
          }),
          writable: new WritableStream<Uint8Array>({ write: (chunk) => { written.push(new TextDecoder().decode(chunk)); } }),
          close: () => undefined,
        };
      },
      startTls: async (connection) => connection,
    },
  };
  return { fake, written, connected };
}

test('sends HEAD and returns the status and Location without following the redirect', async () => {
  const { fake, written, connected } = transport('HTTP/1.1 301 Moved Permanently\r\nLocation: /next\r\nContent-Length: 90000\r\n\r\n');
  const head = await fetchResponseHead('https://example.com/old?x=1', { method: 'HEAD', transport: fake, timeoutMs: 2000 });
  assert.equal(head.status, 301);
  assert.equal(head.headers.get('location'), '/next');
  assert.match(written.join(''), /^HEAD \/old\?x=1 HTTP\/1\.1\r\n/);
  assert.equal(connected.length, 1, 'one request, the redirect is not followed');
});

test('a GET returns as soon as the headers arrive, without downloading the body', async () => {
  const { fake, written } = transport(`HTTP/1.1 200 OK\r\nContent-Length: 5000000\r\n\r\n${'x'.repeat(1000)}`);
  const started = Date.now();
  const head = await fetchResponseHead('https://example.com/', { method: 'GET', transport: fake, timeoutMs: 2000 });
  assert.equal(head.status, 200);
  assert.ok(Date.now() - started < 1500, 'did not wait for the 5 MB body');
  assert.match(written.join(''), /^GET \/ HTTP\/1\.1\r\n/);
});

test('an oversized header block is refused', async () => {
  const { fake } = transport(`HTTP/1.1 200 OK\r\nX-Big: ${'a'.repeat(40_000)}\r\n\r\n`);
  await assert.rejects(fetchResponseHead('https://example.com/', { method: 'HEAD', transport: fake, timeoutMs: 2000 }),
    (error: unknown) => error instanceof OutboundError && error.code === 'RESPONSE_TOO_LARGE');
});

test('a request whose send window closed before writing is not written', async () => {
  const { fake, written } = transport('HTTP/1.1 200 OK\r\n\r\n');
  await assert.rejects(fetchResponseHead('https://example.com/', { method: 'HEAD', transport: fake, writeBy: Date.now() - 1 }),
    (error: unknown) => error instanceof OutboundError && error.code === 'SEND_WINDOW_EXPIRED');
  assert.deepEqual(written, [], 'nothing reached the website');
  const open = transport('HTTP/1.1 200 OK\r\n\r\n');
  const head = await fetchResponseHead('https://example.com/', { method: 'HEAD', transport: open.fake, writeBy: Date.now() + 5000 });
  assert.equal(head.status, 200, 'inside its window the request is sent');
});

test('unsafe addresses and refused destinations never connect', async () => {
  const unsafe = transport('HTTP/1.1 200 OK\r\n\r\n', ['169.254.169.254']);
  await assert.rejects(fetchResponseHead('https://example.com/', { method: 'HEAD', transport: unsafe.fake }),
    (error: unknown) => error instanceof OutboundError && error.code === 'UNSAFE_DESTINATION');
  assert.equal(unsafe.connected.length, 0);
  const refused = transport('HTTP/1.1 200 OK\r\n\r\n');
  await assert.rejects(fetchResponseHead('https://example.com/', { method: 'HEAD', transport: refused.fake,
    validateUrl: () => { throw new OutboundError('UNSAFE_DESTINATION', 'outside scope'); } }), OutboundError);
  assert.equal(refused.connected.length, 0);
});
