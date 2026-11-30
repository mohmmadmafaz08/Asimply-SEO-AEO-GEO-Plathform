import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeUrl, seedUrl, urlHash } from '../supabase/functions/_shared/crawl/url-normalize.ts';
import { normalizeWebsiteUrl } from '../src/lib/utils.ts';

function normalized(raw: string, base?: string): string {
  const result = normalizeUrl(raw, base);
  assert.ok(result.ok, `expected ${raw} to normalize, got ${JSON.stringify(result)}`);
  return result.normalizedUrl;
}

function failure(raw: string, base?: string): string {
  const result = normalizeUrl(raw, base);
  assert.equal(result.ok, false, `expected ${raw} to be rejected`);
  return result.ok ? '' : result.reason;
}

test('scheme and host are lowercased, default ports and fragments removed, bare origin gets "/"', () => {
  assert.equal(normalized('HTTPS://Example.COM:443#top'), 'https://example.com/');
  assert.equal(normalized('http://example.com:80/a#b'), 'http://example.com/a');
  assert.equal(normalized('https://example.com:8443/a'), 'https://example.com:8443/a');
});

test('relative references resolve against the base and dot segments collapse', () => {
  assert.equal(normalized('../c/./d?x=1', 'https://example.com/a/b/page'), 'https://example.com/a/c/d?x=1');
  assert.equal(normalized('/a/%2e%2e/b', 'https://example.com/'), 'https://example.com/b');
  assert.equal(normalized('//example.com/p', 'https://example.com/'), 'https://example.com/p');
});

test('percent-encoding: hex is uppercased, unreserved characters decoded, reserved ones kept', () => {
  assert.equal(normalized('https://example.com/%7euser/%41b'), 'https://example.com/~user/Ab');
  assert.equal(normalized('https://example.com/a%2fb'), 'https://example.com/a%2Fb');
  assert.equal(normalized('https://example.com/caf%c3%a9'), 'https://example.com/caf%C3%A9');
  assert.equal(normalized('https://example.com/café'), 'https://example.com/caf%C3%A9');
  assert.equal(normalized('https://example.com/a b'), 'https://example.com/a%20b');
});

test('trailing slashes are preserved: /about and /about/ are different URLs', () => {
  assert.notEqual(normalized('https://example.com/about'), normalized('https://example.com/about/'));
});

test('international domains become punycode; a trailing dot is kept', () => {
  assert.equal(normalized('https://Bücher.example/de'), 'https://xn--bcher-kva.example/de');
  assert.equal(normalized('https://example.com./'), 'https://example.com./');
});

test('tracking parameters are removed; other parameters keep their order, encoding and repeats', () => {
  assert.equal(
    normalized('https://example.com/p?b=2&utm_source=x&a=1&UTM_Medium=y&a=3&gclid=1&fbclid=2&msclkid=3&q=a+b%20c'),
    'https://example.com/p?b=2&a=1&a=3&q=a+b%20c',
  );
  assert.equal(normalized('https://example.com/p?utm_campaign=z'), 'https://example.com/p');
  assert.equal(normalized('https://example.com/p?'), 'https://example.com/p');
  assert.equal(normalized('https://example.com/p?utm=keep&xutm_source=keep'), 'https://example.com/p?utm=keep&xutm_source=keep');
  assert.equal(normalized('https://example.com/p?%75tm_source=x&k=%7e'), 'https://example.com/p?k=~');
});

test('malformed and unsupported URLs are rejected with a reason', () => {
  assert.equal(failure('not a url'), 'invalid');
  assert.equal(failure('https://'), 'invalid');
  assert.equal(failure('http://exa mple.com/'), 'invalid');
  assert.equal(failure('javascript:alert(1)'), 'unsupported_scheme');
  assert.equal(failure('mailto:a@example.com'), 'unsupported_scheme');
  assert.equal(failure('ftp://example.com/file'), 'unsupported_scheme');
  assert.equal(failure('data:text/html,hi'), 'unsupported_scheme');
  assert.equal(failure('https://user:pass@example.com/'), 'credentials');
  assert.equal(failure(`https://example.com/${'a'.repeat(2100)}`), 'too_long');
});

test('the URL as found is kept separately from its normalized form', () => {
  const result = normalizeUrl('https://Example.com/p?utm_source=x#frag');
  assert.ok(result.ok);
  assert.equal(result.url, 'https://example.com/p?utm_source=x');
  assert.equal(result.normalizedUrl, 'https://example.com/p');
});

// Values computed by Postgres: sha256(convert_to(<seed>, 'UTF8')) with the seed rule of
// create_analysis_run (a bare origin gets "/").
const DATABASE_SEEDS: Array<[string, string, string]> = [
  ['https://mafazstudios.netlify.app', 'https://mafazstudios.netlify.app/',
    '07fb61b803522d6d16d1b54cf0f955a086959d1cb5e19f79bf4f5f50bcd24d83'],
  ['https://xn--bcher-kva.example/de', 'https://xn--bcher-kva.example/de',
    '9f7517a3c6a54a334fcb947f5879d1cccd903ed61b54e5ccfd54fe45d3585c11'],
  ['https://www.example.com/', 'https://www.example.com/',
    '49365e2b6b265ccba4bed01f5fa3cbcf6a028e5354d2b647f5eb37be735991c5'],
];

test('the seed URL and its hash are exactly what the database stores', async () => {
  for (const [projectUrl, seed, hash] of DATABASE_SEEDS) {
    assert.equal(seedUrl(projectUrl), seed);
    assert.equal(await urlHash(seed), hash);
  }
});

// The same corpus is asserted against app_private.crawl_seed_url() in
// supabase/tests/site_crawl_coordinator_test.sql, so both sides canonicalize identically.
const SEED_CORPUS: Array<[string, string]> = [
  ['https://mafazstudios.netlify.app', 'https://mafazstudios.netlify.app/'],
  ['https://example.com/%7euser', 'https://example.com/~user'],
  ['https://example.com/caf%c3%a9', 'https://example.com/caf%C3%A9'],
  ['https://example.com/a%2fb', 'https://example.com/a%2Fb'],
  ['https://example.com/%41%42c', 'https://example.com/ABc'],
  ['https://example.com/100%', 'https://example.com/100%'],
  ['https://example.com./', 'https://example.com./'],
  ['https://xn--bcher-kva.example/de', 'https://xn--bcher-kva.example/de'],
];

test('seedUrl canonicalizes exactly like the database seed function', () => {
  for (const [input, expected] of SEED_CORPUS) assert.equal(seedUrl(input), expected, input);
});

test('normalizing a seed derived from any project URL the app can store returns the same seed', () => {
  for (const typed of ['mafazstudios.netlify.app', 'HTTPS://WWW.Example.com/', 'http://example.com:8080',
    'https://example.com/en/', 'https://bücher.example/de', 'https://example.com/a/b///', 'example.com/Shop',
    'https://example.com/%7eteam', 'https://example.com/caf%c3%a9/menu']) {
    const seed = seedUrl(normalizeWebsiteUrl(typed));
    assert.equal(normalized(seed), seed, `seed for "${typed}"`);
  }
});
