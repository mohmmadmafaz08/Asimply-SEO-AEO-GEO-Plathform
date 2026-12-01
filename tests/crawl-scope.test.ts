import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCrawlScope } from '../supabase/functions/_shared/crawl/scope.ts';
import { assertPublicDestination } from '../supabase/functions/_shared/crawl/destination.ts';
import { fetchVerified, isUnsafeIp, OutboundError, type OutboundTransport } from '../supabase/functions/_shared/outbound.ts';

const scope = createCrawlScope('https://example.com/');

test('only the verified host and its www twin, on default ports, are in scope', () => {
  assert.equal(scope.classify('https://example.com/a').decision, 'eligible');
  assert.equal(scope.classify('https://WWW.example.com/a').decision, 'eligible');
  assert.equal(scope.classify('http://example.com/a').decision, 'eligible');
  assert.equal(scope.classify('https://example.com./a').decision, 'eligible');
  assert.equal(scope.classify('https://blog.example.com/').decision, 'out_of_scope');
  assert.equal(scope.classify('https://example.com.evil.net/').decision, 'out_of_scope');
  assert.equal(scope.classify('https://evil.net/?u=https://example.com').decision, 'out_of_scope');
  assert.equal(scope.classify('https://example.com:8443/').decision, 'out_of_scope');
  assert.equal(scope.classify('https://93.184.216.34/').decision, 'out_of_scope');
  assert.equal(createCrawlScope('https://www.example.com').classify('https://example.com/').decision, 'eligible');
});

test('invalid, credentialed and non-web URLs are invalid; obvious files are non-HTML', () => {
  assert.equal(scope.classify('mailto:x@example.com').decision, 'invalid');
  assert.equal(scope.classify('https://user@example.com/').decision, 'invalid');
  assert.equal(scope.classify('::::').decision, 'invalid');
  assert.equal(scope.classify('https://example.com/brochure.PDF').decision, 'non_html');
  assert.equal(scope.classify('https://example.com/img/a.webp?w=2').decision, 'non_html');
  assert.equal(scope.classify('https://example.com/pdf-guide').decision, 'eligible');
});

test('relative references are classified against their base page', () => {
  const result = scope.classify('/team', 'https://www.example.com/about');
  assert.equal(result.decision, 'eligible');
  assert.equal(result.normalizedUrl, 'https://www.example.com/team');
});

test('assertFetchable refuses out-of-scope destinations before any connection', () => {
  assert.throws(() => scope.assertFetchable(new URL('https://evil.net/')), (error: unknown) =>
    error instanceof OutboundError && error.code === 'UNSAFE_DESTINATION');
  assert.throws(() => scope.assertFetchable(new URL('https://example.com:444/')), OutboundError);
  assert.doesNotThrow(() => scope.assertFetchable(new URL('https://www.example.com/robots.txt')));
});

test('private, loopback, link-local, reserved and mapped addresses are unsafe', () => {
  for (const address of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '0.0.0.0',
    '100.64.0.1', '198.18.0.1', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fc00::1', 'fd12::1',
    '::ffff:127.0.0.1', '::ffff:a9fe:a9fe', '64:ff9b::7f00:1', '2002:7f00:1::1', '2001:db8::1', '::127.0.0.1',
    'ff02::1', 'not-an-ip']) {
    assert.equal(isUnsafeIp(address), true, address);
  }
  for (const address of ['93.184.216.34', '1.1.1.1', '2606:4700:4700::1111']) {
    assert.equal(isUnsafeIp(address), false, address);
  }
});

test('before a provider request the destination must still resolve to public addresses only', async () => {
  const code = async (addresses: string[] | Error) => {
    try {
      await assertPublicDestination('https://example.com/a', async () => {
        if (addresses instanceof Error) throw addresses;
        return addresses;
      });
      return 'ok';
    } catch (error) {
      return error instanceof OutboundError ? error.code : 'other';
    }
  };
  assert.equal(await code(['93.184.216.34']), 'ok');
  assert.equal(await code(['93.184.216.34', '10.0.0.1']), 'UNSAFE_DESTINATION');
  assert.equal(await code(['169.254.169.254']), 'UNSAFE_DESTINATION');
  assert.equal(await code(new Error('ENOTFOUND')), 'DNS_RESOLUTION_FAILED');
});

// Minimal socket fake: each connection answers with one canned HTTP response.
function transport(responses: string[], dns: (host: string, call: number) => string[]) {
  const connected: string[] = [];
  let resolveCalls = 0;
  let index = 0;
  const fake: OutboundTransport = {
    resolveAddresses: async (host) => dns(host, resolveCalls++),
    runtime: {
      connect: async ({ hostname }) => {
        connected.push(hostname);
        const body = responses[index++];
        if (body === undefined) throw new Error('unexpected connection');
        let sent = false;
        return {
          readable: new ReadableStream<Uint8Array>({
            pull(controller) {
              if (sent) return controller.close();
              sent = true;
              controller.enqueue(new TextEncoder().encode(body));
            },
          }),
          writable: new WritableStream<Uint8Array>(),
          close: () => undefined,
        };
      },
      startTls: async (conn) => conn,
    },
  };
  return { fake, connected };
}

const ok = (body: string, status = '200 OK') =>
  `HTTP/1.1 ${status}\r\nContent-Type: text/plain\r\nContent-Length: ${body.length}\r\n\r\n${body}`;
const redirect = (location: string) => `HTTP/1.1 301 Moved\r\nLocation: ${location}\r\nContent-Length: 0\r\n\r\n`;
const crawl = (fake: OutboundTransport) => ({ transport: fake, validateUrl: scope.assertFetchable, maxRedirects: 5 });

test('the fetcher connects only to the validated address and returns non-2xx statuses', async () => {
  const { fake, connected } = transport([ok('missing', '404 Not Found')], () => ['93.184.216.34']);
  const response = await fetchVerified('https://example.com/robots.txt', crawl(fake));
  assert.equal(response.status, 404);
  assert.deepEqual(connected, ['93.184.216.34']);
});

test('a name resolving to the metadata service, or to any private address, is refused before connecting', async () => {
  for (const addresses of [['169.254.169.254'], ['93.184.216.34', '10.0.0.5'], ['::ffff:127.0.0.1']]) {
    const { fake, connected } = transport([ok('x')], () => addresses);
    await assert.rejects(fetchVerified('https://example.com/', crawl(fake)), (error: unknown) =>
      error instanceof OutboundError && error.code === 'UNSAFE_DESTINATION');
    assert.deepEqual(connected, [], `no connection for ${addresses.join(',')}`);
  }
});

test('DNS rebinding: every redirect hop is re-resolved and re-validated', async () => {
  const { fake, connected } = transport([redirect('https://www.example.com/next'), ok('x')],
    (_host, call) => (call === 0 ? ['93.184.216.34'] : ['127.0.0.1']));
  await assert.rejects(fetchVerified('https://example.com/', crawl(fake)), (error: unknown) =>
    error instanceof OutboundError && error.code === 'UNSAFE_DESTINATION');
  assert.deepEqual(connected, ['93.184.216.34']);
});

test('redirects out of scope are refused before connecting; the chain is recorded when allowed', async () => {
  for (const target of ['https://evil.net/', 'http://127.0.0.1/', 'https://example.com:8443/', 'ftp://example.com/']) {
    const { fake, connected } = transport([redirect(target), ok('x')], () => ['93.184.216.34']);
    await assert.rejects(fetchVerified('https://example.com/', crawl(fake)), OutboundError, target);
    assert.equal(connected.length, 1, `only the first hop connected for ${target}`);
  }
  const { fake } = transport([redirect('/a'), redirect('https://www.example.com/b'), ok('done')], () => ['93.184.216.34']);
  const response = await fetchVerified('https://example.com/', crawl(fake));
  assert.equal(response.finalUrl, 'https://www.example.com/b');
  assert.deepEqual(response.redirectChain.map((hop) => [hop.url, hop.status]),
    [['https://example.com/', 301], ['https://example.com/a', 301]]);
  assert.equal(new TextDecoder().decode(response.body), 'done');
});

test('redirect and size caps are enforced', async () => {
  const chain = Array.from({ length: 7 }, (_, i) => redirect(`https://example.com/hop${i}`));
  await assert.rejects(fetchVerified('https://example.com/', crawl(transport(chain, () => ['93.184.216.34']).fake)),
    (error: unknown) => error instanceof OutboundError && error.code === 'TOO_MANY_REDIRECTS');
  const loop = Array.from({ length: 7 }, () => redirect('https://example.com/again'));
  await assert.rejects(fetchVerified('https://example.com/', crawl(transport(loop, () => ['93.184.216.34']).fake)),
    (error: unknown) => error instanceof OutboundError && error.code === 'REDIRECT_LOOP');
  const big = transport([ok('x'.repeat(5000))], () => ['93.184.216.34']).fake;
  await assert.rejects(fetchVerified('https://example.com/', { ...crawl(big), maxBytes: 1024 }),
    (error: unknown) => error instanceof OutboundError && error.code === 'RESPONSE_TOO_LARGE');
});
