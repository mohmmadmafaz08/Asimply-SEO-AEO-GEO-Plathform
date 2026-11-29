import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  extractMetaToken,
  hasSiteVerificationToken,
  SITE_VERIFICATION_META_NAME,
} from '../supabase/functions/_shared/site-verification-meta.ts';

const fixtureUrl = new URL('./fixtures/site-verification-meta.html', import.meta.url);
const fixtureHtml = await readFile(fixtureUrl, 'utf8');
const fixtureToken = 'asimply-verification-fixture-token-0123456789abcdef';

test('accepts the exact token in the homepage meta tag', () => {
  assert.equal(extractMetaToken(fixtureHtml, SITE_VERIFICATION_META_NAME), fixtureToken);
  assert.equal(hasSiteVerificationToken(fixtureHtml, fixtureToken), true);
});

test('rejects a homepage with no verification meta tag', () => {
  const htmlWithoutMeta = fixtureHtml.replace(/<meta\b[^>]*>\s*/i, '');

  assert.equal(extractMetaToken(htmlWithoutMeta, SITE_VERIFICATION_META_NAME), null);
  assert.equal(hasSiteVerificationToken(htmlWithoutMeta, fixtureToken), false);
});

test('rejects a verification meta tag with a different token', () => {
  const htmlWithIncorrectToken = fixtureHtml.replace(fixtureToken, 'incorrect-token');

  assert.equal(hasSiteVerificationToken(htmlWithIncorrectToken, fixtureToken), false);
});
