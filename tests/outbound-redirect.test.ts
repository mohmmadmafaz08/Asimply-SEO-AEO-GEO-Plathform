import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  fetchVerifiedText,
  OutboundError,
  type OutboundTransport,
} from '../supabase/functions/_shared/outbound.ts';

type FakeConnection = {
  response?: string | Uint8Array;
  readError?: Error;
  /** Error raised after the response bytes, e.g. a peer closing without TLS close_notify. */
  errorAfterResponse?: Error;
  /** Keep the stream open after the response, like a keep-alive server. */
  keepOpen?: boolean;
  hang?: boolean;
  handshakeError?: Error;
};

// Mimics Deno: once the readable side reaches EOF the runtime releases the
// resource, and a later close() throws "BadResource: Bad resource ID".
function fakeTransport(
  connections: FakeConnection[],
  addresses: Record<string, string[]> = {},
) {
  const closeCounts: number[] = [];
  const connectedHosts: string[] = [];
  const tlsHostnames: string[] = [];
  let index = 0;
  const open = async (options: { hostname: string }) => {
    const current = index;
    index += 1;
    const connection = connections[current];
    if (!connection) throw new Error('Unexpected connection');
    connectedHosts.push(options.hostname);
    closeCounts[current] = 0;
    let released = false;
    let sent = false;
    const close = () => {
      closeCounts[current] += 1;
      if (released) {
        const error = new Error('Bad resource ID');
        error.name = 'BadResource';
        throw error;
      }
      released = true;
    };
    return {
      readable: new ReadableStream<Uint8Array>({
        // Pull-based so data is delivered before a later error or EOF, as on a real socket.
        pull(controller) {
          if (connection.hang) return new Promise<void>(() => undefined);
          if (connection.readError) {
            controller.error(connection.readError);
            return;
          }
          if (!sent) {
            sent = true;
            controller.enqueue(typeof connection.response === 'string'
              ? new TextEncoder().encode(connection.response)
              : connection.response ?? new Uint8Array());
            return;
          }
          if (connection.keepOpen) return new Promise<void>(() => undefined);
          released = true;
          if (connection.errorAfterResponse) controller.error(connection.errorAfterResponse);
          else controller.close();
        },
      }),
      writable: new WritableStream<Uint8Array>(),
      close,
      handshake: async () => {
        if (connection.handshakeError) throw connection.handshakeError;
      },
    };
  };
  const transport: OutboundTransport = {
    resolveAddresses: async (hostname) => addresses[hostname] ?? ['93.184.216.34'],
    runtime: {
      connect: open,
      startTls: async (conn, options) => {
        tlsHostnames.push(options.hostname);
        return conn;
      },
    },
  };
  return { transport, closeCounts, connectedHosts, tlsHostnames };
}

async function assertOutboundError(promise: Promise<unknown>, code: string) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof OutboundError, `expected OutboundError, got ${String(error)}`);
    assert.equal(error.code, code);
    return true;
  });
}

test('follows redirects when the remote has already closed each socket', async () => {
  const { transport, closeCounts } = fakeTransport([
    { response: 'HTTP/1.1 302 Found\r\nLocation: https://example.com/final\r\nContent-Length: 0\r\n\r\n' },
    { response: 'HTTP/1.1 200 OK\r\nContent-Length: 8\r\n\r\nverified' },
  ]);

  const response = await fetchVerifiedText('https://example.com/', { transport });

  assert.equal(response.text, 'verified');
  assert.equal(response.finalUrl, 'https://example.com/final');
  assert.deepEqual(closeCounts, [1, 1]);
});

// Regression: production read failed 1 ms after sending because the TLS certificate was
// checked against the pinned IP (Deno.connectTls has no server-name option).
test('connects to the validated IP but verifies TLS against the website hostname', async () => {
  const { transport, connectedHosts, tlsHostnames } = fakeTransport([
    { response: 'HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok' },
  ]);

  await fetchVerifiedText('https://mafazstudios.netlify.app/', { transport });

  assert.deepEqual(connectedHosts, ['93.184.216.34']);
  assert.deepEqual(tlsHostnames, ['mafazstudios.netlify.app']);
});

test('reports a failed TLS handshake as an unreachable website, not an unreadable response', async () => {
  const certificateError = new Error('invalid peer certificate: NotValidForName');
  certificateError.name = 'InvalidData';
  const { transport, closeCounts } = fakeTransport([{ handshakeError: certificateError }]);
  const events: string[] = [];

  await assert.rejects(
    fetchVerifiedText('https://example.com/', {
      transport,
      onDiagnostic: (event, details) => events.push(`${event}:${details.error_name ?? ''}`),
    }),
    (error: unknown) => error instanceof OutboundError &&
      error.code === 'WEBSITE_UNREACHABLE' && /TLS/.test(error.message),
  );
  assert.ok(events.includes('connection_attempt_failed:InvalidData'));
  assert.deepEqual(closeCounts, [1]);
});

test('accepts a close-delimited body when the peer closes without TLS close_notify', async () => {
  const eof = new Error('peer closed connection without sending TLS close_notify');
  eof.name = 'UnexpectedEof';
  const { transport } = fakeTransport([{
    response: 'HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n\r\n<html><head></head></html>',
    errorAfterResponse: eof,
  }]);

  const response = await fetchVerifiedText('https://example.com/', { transport });

  assert.equal(response.text, '<html><head></head></html>');
});

test('fails when the connection breaks before a length-delimited body is complete', async () => {
  const reset = new Error('connection reset');
  const { transport } = fakeTransport([{
    response: 'HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\npartial',
    errorAfterResponse: reset,
  }]);

  await assertOutboundError(fetchVerifiedText('https://example.com/', { transport }), 'RESPONSE_READ_FAILED');
});

test('stops at the final chunk even if the server keeps the connection open', async () => {
  const { transport } = fakeTransport([{
    response: 'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nok\r\n0\r\n\r\n',
    keepOpen: true,
  }]);

  const response = await fetchVerifiedText('https://example.com/', { transport, timeoutMs: 1_000 });

  assert.equal(response.text, 'ok');
});

test('decodes a chunked Netlify-style response and reports its content type', async () => {
  const { transport } = fakeTransport([{
    response: 'HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\n' +
      'Transfer-Encoding: chunked\r\nConnection: close\r\n\r\n' +
      '6\r\n<html>\r\n7\r\n</html>\r\n0\r\n\r\n',
  }]);

  const response = await fetchVerifiedText('https://example.com/', { transport });

  assert.equal(response.text, '<html></html>');
  assert.equal(response.contentType, 'text/html; charset=utf-8');
});

test('allows a same-site redirect between www and the apex domain', async () => {
  const { transport } = fakeTransport([
    { response: 'HTTP/1.1 301 Moved\r\nLocation: https://www.example.com/\r\n\r\n' },
    { response: 'HTTP/1.1 200 OK\r\n\r\nok' },
  ]);

  const response = await fetchVerifiedText('http://example.com/', { transport });

  assert.equal(response.finalUrl, 'https://www.example.com/');
});

test('refuses to follow a redirect to another domain', async () => {
  const { transport, connectedHosts } = fakeTransport([
    { response: 'HTTP/1.1 302 Found\r\nLocation: https://attacker.example/\r\n\r\n' },
  ]);

  await assertOutboundError(fetchVerifiedText('https://example.com/', { transport }), 'UNSAFE_DESTINATION');
  assert.equal(connectedHosts.length, 1);
});

test('refuses a same-host redirect whose address resolves to a private network', async () => {
  const { transport } = fakeTransport(
    [{ response: 'HTTP/1.1 302 Found\r\nLocation: https://www.example.com/\r\n\r\n' }],
    { 'www.example.com': ['169.254.169.254'] },
  );

  await assertOutboundError(fetchVerifiedText('https://example.com/', { transport }), 'UNSAFE_DESTINATION');
});

test('refuses redirects to non-HTTP schemes', async () => {
  const { transport } = fakeTransport([
    { response: 'HTTP/1.1 302 Found\r\nLocation: file:///etc/passwd\r\n\r\n' },
  ]);

  await assertOutboundError(fetchVerifiedText('https://example.com/', { transport }), 'INVALID_WEBSITE_URL');
});

test('stops after the redirect limit', async () => {
  const hops = [1, 2, 3, 4, 5].map((n) => ({ response: `HTTP/1.1 302 Found\r\nLocation: /hop${n}\r\n\r\n` }));
  const { transport } = fakeTransport(hops);

  await assertOutboundError(fetchVerifiedText('https://example.com/', { transport }), 'TOO_MANY_REDIRECTS');
});

test('reports a redirect loop as soon as a URL is revisited', async () => {
  const again = { response: 'HTTP/1.1 302 Found\r\nLocation: /again\r\n\r\n' };
  const { transport, connectedHosts } = fakeTransport([again, again, again, again, again]);

  await assertOutboundError(fetchVerifiedText('https://example.com/', { transport }), 'REDIRECT_LOOP');
  assert.equal(connectedHosts.length, 2, 'the loop is detected before connecting a third time');
  const back = fakeTransport([
    { response: 'HTTP/1.1 301 Moved\r\nLocation: /b\r\n\r\n' },
    { response: 'HTTP/1.1 301 Moved\r\nLocation: https://example.com/#top\r\n\r\n' },
  ]);
  await assertOutboundError(fetchVerifiedText('https://example.com/', { transport: back.transport }), 'REDIRECT_LOOP');
});

test('times out a website that never responds and releases the socket', async () => {
  const { transport, closeCounts } = fakeTransport([{ hang: true }]);

  await assertOutboundError(
    fetchVerifiedText('https://example.com/', { transport, timeoutMs: 50 }),
    'WEBSITE_TIMEOUT',
  );
  assert.deepEqual(closeCounts, [1]);
});

test('rejects an oversized response', async () => {
  const big = new Uint8Array(600 * 1024).fill(97);
  const { transport } = fakeTransport([{ response: big }]);

  await assertOutboundError(fetchVerifiedText('https://example.com/', { transport }), 'RESPONSE_TOO_LARGE');
});

test('reports a response body read failure without throwing a raw runtime error', async () => {
  const { transport } = fakeTransport([{ readError: new Error('connection reset') }]);

  await assertOutboundError(fetchVerifiedText('https://example.com/', { transport }), 'RESPONSE_READ_FAILED');
});

test('reports DNS resolution failures', async () => {
  const { transport } = fakeTransport([]);
  transport.resolveAddresses = async () => {
    throw new Error('ENOTFOUND');
  };

  await assertOutboundError(fetchVerifiedText('https://example.com/', { transport }), 'DNS_RESOLUTION_FAILED');
});

test('reports non-2xx website responses', async () => {
  const { transport } = fakeTransport([{ response: 'HTTP/1.1 404 Not Found\r\n\r\nmissing' }]);

  await assertOutboundError(fetchVerifiedText('https://example.com/', { transport }), 'HTTP_ERROR_STATUS');
});

test('rejects URLs with embedded credentials', async () => {
  const { transport } = fakeTransport([]);

  await assertOutboundError(
    fetchVerifiedText('https://user:pass@example.com/', { transport }),
    'INVALID_WEBSITE_URL',
  );
});
