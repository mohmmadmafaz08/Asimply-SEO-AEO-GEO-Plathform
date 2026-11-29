import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  checkSiteVerificationToken,
  extractMetaToken,
  hasSiteVerificationToken,
  SITE_VERIFICATION_META_NAME,
} from '../supabase/functions/_shared/site-verification-meta.ts';

const fixtureUrl = new URL('./fixtures/site-verification-meta.html', import.meta.url);
const fixtureHtml = await readFile(fixtureUrl, 'utf8');
const fixtureToken = 'asimply-verification-fixture-token-0123456789abcdef';

function page(head: string, body = ''): string {
  return `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
}

test('accepts the exact token in the homepage meta tag', () => {
  assert.equal(extractMetaToken(fixtureHtml, SITE_VERIFICATION_META_NAME), fixtureToken);
  assert.equal(hasSiteVerificationToken(fixtureHtml, fixtureToken), true);
});

test('rejects a homepage with no verification meta tag', () => {
  const htmlWithoutMeta = fixtureHtml.replace(/<meta\b[^>]*>\s*/i, '');

  assert.equal(extractMetaToken(htmlWithoutMeta, SITE_VERIFICATION_META_NAME), null);
  assert.equal(checkSiteVerificationToken(htmlWithoutMeta, fixtureToken), 'missing');
});

test('rejects a verification meta tag with a different token', () => {
  const htmlWithIncorrectToken = fixtureHtml.replace(fixtureToken, 'incorrect-token');

  assert.equal(checkSiteVerificationToken(htmlWithIncorrectToken, fixtureToken), 'mismatch');
});

test('accepts content before name, single quotes, unquoted values and uppercase markup', () => {
  for (const tag of [
    `<meta content="${fixtureToken}" name="asimply-site-verification">`,
    `<meta name='asimply-site-verification' content='${fixtureToken}' />`,
    `<meta name=asimply-site-verification content=${fixtureToken}>`,
    `<META NAME="Asimply-Site-Verification" CONTENT="${fixtureToken}">`,
    `<meta\n  name = "asimply-site-verification"\n  content = " ${fixtureToken} "\n/>`,
  ]) {
    assert.equal(checkSiteVerificationToken(page(tag), fixtureToken), 'matched', tag);
  }
});

test('accepts server-rendered heads with duplicated tags like the TanStack Start output', () => {
  const tag = `<meta name="asimply-site-verification" content="${fixtureToken}"/>`;
  const html = page(`<meta charSet="utf-8"/>${tag}<title>Studio</title><meta name="twitter:card" content="x"/>${tag}`);

  assert.equal(checkSiteVerificationToken(html, fixtureToken), 'matched');
});

test('ignores the token inside scripts, comments, styles, templates and page text', () => {
  for (const head of [
    `<script>document.head.innerHTML += '<meta name="asimply-site-verification" content="${fixtureToken}">'</script>`,
    `<!-- <meta name="asimply-site-verification" content="${fixtureToken}"> -->`,
    `<style>/* <meta name="asimply-site-verification" content="${fixtureToken}"> */</style>`,
    `<template><meta name="asimply-site-verification" content="${fixtureToken}"></template>`,
    `<link rel="x" href="<meta name='asimply-site-verification' content='${fixtureToken}'>">`,
  ]) {
    assert.equal(checkSiteVerificationToken(page(head), fixtureToken), 'missing', head);
  }
});

test('ignores a meta tag that appears only in the body', () => {
  const html = page('<title>x</title>', `<meta name="asimply-site-verification" content="${fixtureToken}">`);

  assert.equal(checkSiteVerificationToken(html, fixtureToken), 'missing');
});

test('ignores the token when it is in another attribute or another meta name', () => {
  for (const tag of [
    `<meta name="description" content="${fixtureToken}">`,
    `<meta name="asimply-site-verification" data-content="${fixtureToken}">`,
    `<meta property="asimply-site-verification" content="${fixtureToken}">`,
  ]) {
    assert.notEqual(checkSiteVerificationToken(page(tag), fixtureToken), 'matched', tag);
  }
});

test('does not accept a token that merely contains the expected token', () => {
  const html = page(`<meta name="asimply-site-verification" content="${fixtureToken}-extra">`);

  assert.equal(checkSiteVerificationToken(html, fixtureToken), 'mismatch');
});

test('handles HTML whose head is implied, ending at the body tag', () => {
  const html = `<meta name="asimply-site-verification" content="${fixtureToken}"><body>hello</body>`;

  assert.equal(checkSiteVerificationToken(html, fixtureToken), 'matched');
});
