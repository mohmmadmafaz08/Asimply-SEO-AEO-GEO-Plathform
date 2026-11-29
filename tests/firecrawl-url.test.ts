import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  PublicWebsiteUrlError,
  validatePublicWebsiteUrl,
} from '../supabase/functions/_shared/public-website-url.ts';

const publicResolver = async () => ['93.184.216.34'];

test('accepts a public HTTP(S) URL after DNS validation', async () => {
  const url = await validatePublicWebsiteUrl(
    'https://www.example.com/path?query=value',
    publicResolver,
  );

  assert.equal(url, 'https://www.example.com/path?query=value');
});

test('rejects non-web protocols, credentials, and local hostnames', async () => {
  for (const value of [
    'file:///etc/passwd',
    'https://user:pass@example.com/',
    'http://localhost/',
    'http://service.internal/',
    'http://printer.local/',
    'http://router.lan/',
    'http://host.home.arpa/',
  ]) {
    await assert.rejects(
      validatePublicWebsiteUrl(value, publicResolver),
      PublicWebsiteUrlError,
      value,
    );
  }
});

test('rejects private, link-local, documentation, and loopback IP literals', async () => {
  for (const value of [
    'http://127.0.0.1/',
    'http://10.2.3.4/',
    'http://169.254.169.254/',
    'http://192.0.2.10/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[fd00::1]/',
  ]) {
    await assert.rejects(
      validatePublicWebsiteUrl(value, publicResolver),
      (error: unknown) =>
        error instanceof PublicWebsiteUrlError && error.code === 'unsafe_address',
      value,
    );
  }
});

test('rejects DNS answers containing any private address', async () => {
  await assert.rejects(
    validatePublicWebsiteUrl('https://mixed.example.com/', async () => [
      '93.184.216.34',
      '10.0.0.8',
    ]),
    (error: unknown) =>
      error instanceof PublicWebsiteUrlError && error.code === 'unsafe_address',
  );
});

test('fails closed when the hostname cannot be resolved', async () => {
  await assert.rejects(
    validatePublicWebsiteUrl('https://unresolved.example.com/', async () => {
      throw new Error('DNS unavailable');
    }),
    (error: unknown) =>
      error instanceof PublicWebsiteUrlError && error.code === 'dns_resolution_failed',
  );
});
