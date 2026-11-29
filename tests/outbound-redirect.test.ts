import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchVerifiedText } from '../supabase/functions/_shared/outbound.ts';

test('follows redirects when the remote has already closed each socket', async () => {
  const responses = [
    'HTTP/1.1 302 Found\r\nLocation: https://example.com/final\r\nContent-Length: 0\r\n\r\n',
    'HTTP/1.1 200 OK\r\nContent-Length: 8\r\n\r\nverified',
  ];
  const closeCounts: number[] = [];
  const remotelyClosed: boolean[] = [];
  let connectionIndex = 0;

  const runtime = {
    connect: async () => {
      throw new Error('Unexpected plain HTTP connection');
    },
    connectTls: async () => {
      const index = connectionIndex;
      connectionIndex += 1;
      closeCounts[index] = 0;
      remotelyClosed[index] = false;
      const bytes = new TextEncoder().encode(responses[index]);
      const closeSocket = () => {
        closeCounts[index] += 1;
        if (remotelyClosed[index]) {
          const error = new Error('Bad resource ID');
          error.name = 'BadResource';
          throw error;
        }
      };

      return {
        readable: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(bytes);
            remotelyClosed[index] = true;
            controller.close();
          },
        }),
        writable: new WritableStream<Uint8Array>({
          close: closeSocket,
        }),
        close: closeSocket,
      };
    },
  };
  const transport = {
    resolveAddresses: async () => ['93.184.216.34'],
    runtime,
  };

  const content = await fetchVerifiedText('https://example.com/', { transport });

  assert.equal(content, 'verified');
  assert.deepEqual(closeCounts, [1, 1]);
});
