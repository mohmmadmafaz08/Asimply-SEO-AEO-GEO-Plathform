import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractHtml, type HtmlObservation } from '../supabase/functions/_shared/crawl/html/extract.ts';
import { linkHeaderCanonicals } from '../supabase/functions/_shared/crawl/indexability.ts';
import { buildPageRecord } from '../supabase/functions/_shared/crawl/page-builder.ts';
import type { ProviderPage } from '../supabase/functions/_shared/crawl/provider.ts';
import { createCrawlScope } from '../supabase/functions/_shared/crawl/scope.ts';
import { observeSource } from '../supabase/functions/_shared/crawl/source.ts';

// Regression tests for the six defects found in the M4.4 acceptance review (docs/DEVELOPMENT_STATUS.md).

const HOSTS = new Set(['example.com', 'www.example.com']);
const ARTICLE = '<h1>Garden care</h1><p>Water the roses every morning before the sun is high.</p><ul><li>Prune in spring</li></ul>';
const ARTICLE_WORDS = 15;

async function extract(html: string): Promise<HtmlObservation> {
  const result = await extractHtml(html, { documentUrl: 'https://example.com/page', hosts: HOSTS, observedIn: 'rendered' });
  assert.ok(!('error' in result));
  return result;
}
const doc = (body: string) => `<!doctype html><html lang="en"><head><title>T</title></head><body>${body}</body></html>`;

// Defect 1: content text without <main>

test('without <main>: scripts, styles, inlined frames, navigation, page chrome and form options are not content', async () => {
  const result = await extract(doc(`<div id="root"><header><nav><a href="/">Home</a> <a href="/about">About us</a></nav></header>`
    + `<div class="page">${ARTICLE}<select><option>Afghanistan</option><option>Albania</option></select></div>`
    + `<aside>Related posts you may like</aside><div role="navigation">Breadcrumb trail here</div>`
    + `<footer>© 2026 Example Co. All rights reserved.</footer></div>`
    + `<script>window.__DATA__ = {"lots": "of javascript tokens here"}; function f() { return 1 }</script>`
    + `<style>.a { color: red }</style><noscript>Enable JavaScript to continue</noscript>`
    + `<div data-original-tag="iframe"><html><body><p>Third party embed text must not count</p></body></html></div>`));
  assert.equal(result.content.wordCount, ARTICLE_WORDS);
});

test('the same article with and without semantic HTML has the same word count, hash and SimHash', async () => {
  const semantic = await extract(doc(`<header><nav><a href="/">Home</a></nav></header><main>${ARTICLE}</main>`
    + `<footer>© 2026 Example Co</footer><script>track("page")</script>`));
  const divs = await extract(doc(`<div id="app"><div role="banner"><div role="navigation"><a href="/">Home</a></div></div>`
    + `<div>${ARTICLE}</div><div role="contentinfo">© 2026 Example Co</div></div><script>track("page")</script>`));
  assert.equal(semantic.content.wordCount, ARTICLE_WORDS);
  assert.equal(divs.content.wordCount, ARTICLE_WORDS);
  assert.equal(divs.content.contentHash, semantic.content.contentHash);
  assert.equal(divs.content.simhash, semantic.content.simhash);
});

test('inside <main>, scripts and navigation are excluded but section headers and footers are kept', async () => {
  const result = await extract(doc(`<main><nav>On this page: intro, care</nav><article><header><h2>Roses</h2></header>`
    + `<p>Roses need sun.</p><footer>Posted in gardening</footer></article><script>var x = "not content"</script></main>`));
  assert.equal(result.content.wordCount, 7, 'Roses + Roses need sun. + Posted in gardening');
});

test('an article header outside <main> is content; only page-level header and footer are chrome', async () => {
  const result = await extract(doc(`<header>Site banner words</header><article><header><h1>Title here</h1></header>`
    + `<p>Body text.</p><footer>Article footer note</footer></article><footer>Site footer words</footer>`));
  assert.equal(result.content.wordCount, 7, 'Title here + Body text. + Article footer note');
});

test('an empty <main> falls back to the body instead of reporting no content', async () => {
  const result = await extract(doc(`<nav>Menu</nav><main></main><div>${ARTICLE}</div>`));
  assert.equal(result.content.wordCount, ARTICLE_WORDS);
});

test('content statistics count the content region, not navigation or footer lists', async () => {
  const result = await extract(doc(`<nav><ul><li>Home</li><li>About</li></ul></nav><main>${ARTICLE}<form><input></form></main>`
    + `<footer><ul><li>Privacy</li></ul><p>Footer paragraph</p><form><input></form></footer>`));
  assert.equal(result.content.paragraphs, 1);
  assert.equal(result.content.lists, 1);
  assert.equal(result.content.listItems, 1);
  assert.equal(result.content.forms, 1);
  assert.equal(result.content.landmarks.nav, 1, 'landmark counts still describe the whole page');
  assert.equal(result.content.landmarks.footer, 1);
});

// Defect 3: duplicate questions for <hN><button>question?</button></hN>

test('an accordion button inside a heading is one question, not two', async () => {
  const result = await extract(doc('<main><section><h2>FAQ</h2><h3><button aria-controls="a1">What is it?</button></h3>'
    + '<div id="a1"><p>An answer of five words.</p></div><h3><button aria-controls="a2">Is it free?</button></h3>'
    + '<div id="a2" hidden><p>Yes.</p></div></section></main>'));
  assert.deepEqual(result.questions.map((q) => [q.question, q.answerPresent, q.answerWords, q.inFaqSection]),
    [['What is it?', true, 5, true], ['Is it free?', true, 1, true]]);
});

test('a heading with a different question than its button keeps both', async () => {
  const result = await extract(doc('<main><h3>Shipping questions?<button>Do you ship abroad?</button></h3></main>'));
  assert.equal(result.questions.length, 2);
});

// Defect 4: Link header canonicals are validated like HTML canonicals

test('Link header canonicals are normalized and bounded; an over-long one is invalid, not stored', () => {
  const long = `https://example.com/${'a'.repeat(3000)}`;
  assert.deepEqual(linkHeaderCanonicals(`<${long}>; rel="canonical"`, 'https://example.com/'), { canonicals: [], invalid: 1 });
  assert.deepEqual(linkHeaderCanonicals('<https://user:pw@example.com/x>; rel=canonical, <ftp://example.com/y>; rel="canonical"',
    'https://example.com/'), { canonicals: [], invalid: 2 });
  assert.deepEqual(linkHeaderCanonicals('</a?utm_source=x>; rel="canonical", </style.css>; rel=preload', 'https://example.com/'),
    { canonicals: ['https://example.com/a?utm_source=x'], invalid: 0 });
});

test('a page whose only canonical is an over-long Link header gets canonical_kind invalid and no canonical_url', async () => {
  const provider: ProviderPage = { httpStatus: 200, finalUrl: null, contentType: 'text/html', creditsUsed: 1, markdown: 'x',
    rawHtml: doc('<main><p>hello</p></main>') };
  const record = await buildPageRecord({
    url: 'https://example.com/page', finalUrl: 'https://example.com/page', scope: createCrawlScope('https://example.com/'), provider,
    source: { status: 'collected', httpStatus: 200, finalUrl: 'https://example.com/page', redirectChain: [], xRobotsTag: null,
      contentType: 'text/html', html: null, linkHeader: `<https://example.com/${'a'.repeat(3000)}>; rel="canonical"` },
  });
  assert.equal(record.page.canonical_kind, 'invalid');
  assert.equal(record.page.canonical_url, null);
  assert.deepEqual((record.page.head_source as Record<string, unknown>).link_header_canonicals, []);
});

// Defect 5: fragment flag on merged targets

test('a target reached by "#top" and by a real link is not a fragment, and keeps the real link as its representative', async () => {
  const result = await extract(doc('<main><a href="#top">Top</a><nav><a href="/page" rel="nofollow">This page</a></nav></main>'));
  assert.equal(result.links.length, 1);
  assert.deepEqual([result.links[0].isFragment, result.links[0].anchorText, result.links[0].occurrences, result.links[0].landmark],
    [false, 'This page', 2, 'nav']);
  assert.deepEqual(result.links[0].rel, ['nofollow']);
});

test('a target reached only by fragments stays a fragment', async () => {
  const result = await extract(doc('<main><a href="#a">A</a><a href="#b">B</a></main>'));
  assert.deepEqual([result.links[0].isFragment, result.links[0].occurrences], [true, 2]);
});

// Defect 6: source HTML is decoded with its declared charset

function fetcherFor(body: Uint8Array, contentType: string | null) {
  return async () => ({
    status: 200, finalUrl: 'https://example.com/page', redirectChain: [], body,
    headers: new Headers(contentType ? { 'content-type': contentType } : {}),
  });
}
const latin1 = (text: string) => Uint8Array.from([...text].map((char) => char.charCodeAt(0)));
const html = (title: string, meta = '') => `<html><head>${meta}<title>${title}</title></head><body></body></html>`;

test('source HTML uses the charset from Content-Type', async () => {
  const source = await observeSource('https://example.com/page', fetcherFor(latin1(html('Café crème')), 'text/html; charset=ISO-8859-1'), 1000);
  assert.ok(source.status === 'collected' && source.html?.includes('Café crème'));
});

test('source HTML without a header charset uses <meta charset> from the first bytes', async () => {
  const source = await observeSource('https://example.com/page', fetcherFor(latin1(html('Café', '<meta charset="windows-1252">')), 'text/html'), 1000);
  assert.ok(source.status === 'collected' && source.html?.includes('Café'));
  const equiv = await observeSource('https://example.com/page',
    fetcherFor(latin1(html('Crème', '<meta http-equiv="Content-Type" content="text/html; charset=iso-8859-1">')), null), 1000);
  assert.ok(equiv.status === 'collected' && equiv.html?.includes('Crème'));
});

test('a UTF-8 BOM wins, and an unknown charset label falls back to UTF-8', async () => {
  const utf8 = new TextEncoder().encode(html('Ünïcode'));
  const bom = await observeSource('https://example.com/page',
    fetcherFor(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8]), 'text/html; charset=iso-8859-1'), 1000);
  assert.ok(bom.status === 'collected' && bom.html?.includes('Ünïcode') && !bom.html.startsWith('﻿'));
  const unknown = await observeSource('https://example.com/page', fetcherFor(utf8, 'text/html; charset=x-made-up'), 1000);
  assert.ok(unknown.status === 'collected' && unknown.html?.includes('Ünïcode'));
});
