import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getFunctionErrorMessage } from '../src/lib/api/functionError.ts';

test('shows the Edge Function error response and HTTP status', async () => {
  const error = Object.assign(new Error('Edge Function returned a non-2xx status code'), {
    context: new Response(
      JSON.stringify({ error: 'The exact HTML verification meta tag was not found' }),
      { status: 422 },
    ),
  });

  assert.equal(
    await getFunctionErrorMessage(error),
    'HTTP 422: The exact HTML verification meta tag was not found',
  );
});

test('shows an Edge Function 400 response body', async () => {
  const error = Object.assign(new Error('Edge Function returned a non-2xx status code'), {
    context: new Response(JSON.stringify({ error: 'Invalid verification request' }), {
      status: 400,
    }),
  });

  assert.equal(
    await getFunctionErrorMessage(error),
    'HTTP 400: Invalid verification request',
  );
});

test('shows a structured Edge Function error response', async () => {
  const error = Object.assign(new Error('Edge Function returned a non-2xx status code'), {
    context: new Response(
      JSON.stringify({
        error: {
          code: 'WEBSITE_NOT_VERIFIED',
          message: 'Verify website ownership before starting analysis.',
        },
      }),
      { status: 409 },
    ),
  });

  assert.equal(
    await getFunctionErrorMessage(error),
    'HTTP 409: Verify website ownership before starting analysis.',
  );
});

test('appends the request ID so a failure can be traced in the function logs', async () => {
  const error = Object.assign(new Error('Edge Function returned a non-2xx status code'), {
    context: new Response(
      JSON.stringify({
        success: false,
        code: 'META_TAG_NOT_FOUND',
        error: 'The verification meta tag was not found.',
        requestId: 'req-123',
      }),
      { status: 422 },
    ),
  });

  assert.equal(
    await getFunctionErrorMessage(error),
    'HTTP 422: The verification meta tag was not found. (Request ID: req-123)',
  );
});

test('retains the HTTP status when the error body is not JSON', async () => {
  const error = Object.assign(new Error('Edge Function returned a non-2xx status code'), {
    context: new Response('upstream failure', { status: 502 }),
  });

  assert.equal(
    await getFunctionErrorMessage(error),
    'HTTP 502: Edge Function returned a non-2xx status code',
  );
});
