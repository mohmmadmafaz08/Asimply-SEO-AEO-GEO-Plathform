import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeHtml } from '../supabase/functions/_shared/crawl/charset.ts';
import { MAX_CONTENT_CHARS } from '../supabase/functions/_shared/crawl/html/content.ts';
import { extractHtml, type HtmlObservation } from '../supabase/functions/_shared/crawl/html/extract.ts';
import { MAX_ANSWER_CHARS } from '../supabase/functions/_shared/crawl/html/questions.ts';
import { buildPageRecord } from '../supabase/functions/_shared/crawl/page-builder.ts';
import type { ProviderPage } from '../supabase/functions/_shared/crawl/provider.ts';
import { createCrawlScope } from '../supabase/functions/_shared/crawl/scope.ts';

// Regression tests for the M4.4 follow-up review (findings 1-4, docs/DEVELOPMENT_STATUS.md).

const HOSTS = new Set(['example.com']);
async function extract(html: string): Promise<HtmlObservation> {
  const result = await extractHtml(html, { documentUrl: 'https://example.com/page', hosts: HOSTS, observedIn: 'rendered' });
  assert.ok(!('error' in result));
  return result;
}
const doc = (body: string) => `<!doctype html><html lang="en"><head><title>T</title></head><body>${body}</body></html>`;
type Row = Record<string, unknown>;
async function record(html: string) {
  const provider: ProviderPage = { httpStatus: 200, finalUrl: null, contentType: 'text/html', creditsUsed: 1, markdown: 'x', rawHtml: html };
  return (await buildPageRecord({ url: 'https://example.com/page', finalUrl: 'https://example.com/page',
    scope: createCrawlScope('https://example.com/'), provider, source: { status: 'not_checked', reason: 'test' } })).page;
}

// Finding 1: static visibility policy for the content region

test('hidden descendants of the content region are not content (text, hash and statistics)', async () => {
  const visible = await extract(doc('<main><p>Visible words only here</p></main>'));
  const withHidden = await extract(doc('<main><p>Visible words only here</p><div hidden><p>Secret draft text</p><ul><li>x</li></ul></div></main>'));
  assert.equal(withHidden.content.wordCount, 4);
  assert.equal(withHidden.content.contentHash, visible.content.contentHash);
  assert.equal(withHidden.content.simhash, visible.content.simhash);
  assert.deepEqual([withHidden.content.paragraphs, withHidden.content.lists], [1, 0]);
});

test('hidden="until-found" content is searchable by browsers and stays content', async () => {
  const result = await extract(doc('<main><p>Intro words</p><div hidden="until-found"><p>Expandable answer text</p></div></main>'));
  assert.equal(result.content.wordCount, 5);
});

test('a <main> with a hidden ancestor, or inside excluded chrome, is not the content region', async () => {
  const hiddenAncestor = await extract(doc('<div hidden><main><p>Old hidden main</p></main></div><div><p>Shown words</p></div>'));
  assert.equal(hiddenAncestor.content.wordCount, 2);
  const inAside = await extract(doc('<aside><main><p>Sidebar main text here</p></main></aside><div><p>Real body text</p></div>'));
  assert.equal(inAside.content.wordCount, 3);
});

test('multiple mains: the first eligible one with words wins; hidden and empty ones are skipped', async () => {
  const result = await extract(doc('<main hidden><p>Hidden first main</p></main><main></main>'
    + '<main><p>Second visible main</p></main><main><p>Third main words</p></main>'));
  assert.equal(result.content.wordCount, 3);
  const roleMain = await extract(doc('<nav>Menu</nav><div role=" MAIN "><p>Role main content</p></div><p>Outside text</p>'));
  assert.equal(roleMain.content.wordCount, 3);
});

test('aria-hidden content is visible to sighted readers and stays content (static policy)', async () => {
  const result = await extract(doc('<main><p>Plain words</p><p aria-hidden="true">Decorative tagline</p></main>'));
  assert.equal(result.content.wordCount, 4);
});

// Finding 2: accordion answer association

test('a deduplicated heading+button question keeps the aria-controls answer, even beyond the next heading', async () => {
  const result = await extract(doc('<main><section><h2>FAQ</h2>'
    + '<h3><button aria-controls="a1">First question?</button></h3><h3><button aria-controls="a2">Second question?</button></h3>'
    + '<div id="a1"><p>Answer one has five words.</p></div><div id="a2"><p>Answer two.</p></div></section></main>'));
  assert.deepEqual(result.questions.map((q) => [q.question, q.answerWords]),
    [['First question?', 5], ['Second question?', 2]], 'explicit association beats sibling position');
  assert.equal(result.questions.length, 2, 'each question counted once');
});

test('nested answer containers are found by id; a missing target falls back to the sibling answer', async () => {
  const nested = await extract(doc('<main><h3><button aria-controls="deep">Where is it?</button></h3>'
    + '<div><section><div id="deep"><p>Deep inside three containers.</p></div></section></div></main>'));
  assert.equal(nested.questions[0].answerWords, 4);
  const missing = await extract(doc('<main><h3><button aria-controls="nope">Is it here?</button></h3><p>Sibling answer text.</p></main>'));
  assert.deepEqual([missing.questions.length, missing.questions[0].answerWords], [1, 3]);
});

// Finding 3: content truncation provenance

test('content longer than the extraction cap is truncated: no fingerprints, status truncated', async () => {
  const prefix = 'alpha beta gamma delta '.repeat(Math.ceil((MAX_CONTENT_CHARS + 1000) / 23));
  const a = await extract(doc(`<main><p>${prefix} ending one</p></main>`));
  const b = await extract(doc(`<main><p>${prefix} a completely different ending</p></main>`));
  for (const result of [a, b]) {
    assert.equal(result.content.textTruncated, true);
    assert.equal(result.content.contentHash, null, 'a prefix hash must not look like a whole-page hash');
    assert.equal(result.content.simhash, null);
    assert.ok(result.truncation.content);
  }
  const page = await record(doc(`<main><p>${prefix}</p></main>`));
  assert.equal((page.signal_status as Row).content, 'truncated');
  assert.equal(page.content_hash, null);
  assert.equal(page.simhash, null);
});

test('content within the cap keeps its fingerprints and is collected', async () => {
  const page = await record(doc('<main><p>Short page text.</p></main>'));
  assert.equal((page.signal_status as Row).content, 'collected');
  assert.match(String(page.content_hash), /^[0-9a-f]{64}$/);
});

test('a document cut at the node or depth limit has no content fingerprints', async () => {
  // The main content is complete; an unrelated subtree after it is cut at the depth limit. The page as a
  // whole was not fully observed, so its fingerprint cannot stand for the whole page.
  const result = await extract(doc(`<main><p>Main text here</p></main>${'<div>'.repeat(300)}<p>deep</p>`));
  assert.ok(result.truncation.nodes);
  assert.equal(result.content.wordCount, 3);
  assert.equal(result.content.contentHash, null);
  assert.equal(result.content.simhash, null);
});

test('answer lengths capped at MAX_ANSWER_CHARS are marked as lower bounds, per question position', async () => {
  const long = 'word '.repeat(Math.ceil(MAX_ANSWER_CHARS / 5) + 100);
  const result = await extract(doc(`<main><h3>Short one?</h3><p>Yes it is.</p><h3>Long one?</h3><p>${long}</p></main>`));
  assert.deepEqual(result.questions.map((q) => q.answerWordsCapped), [false, true]);
  const page = await record(doc(`<main><h3>Short one?</h3><p>Yes it is.</p><h3>Long one?</h3><p>${long}</p></main>`));
  assert.deepEqual((page.content_stats as Row).answer_words_capped, [1]);
});

// Finding 5: parser resource limits. The tree builder can create far more nodes than the input has
// characters (formatting-element reconstruction); the parse itself must be bounded.

const reconstruction = (n: number) => `<p>${Array.from({ length: n }, (_, i) => `<b id=${i}>`).join('')}${'<p>x'.repeat(n)}`;

test('a document that would build millions of nodes from 30 KB is refused during parsing', async () => {
  const html = doc(reconstruction(1_500)); // about 2.25 million elements if fully built
  assert.ok(html.length < 40_000);
  const result = await extractHtml(html, { documentUrl: 'https://example.com/page', hosts: HOSTS, observedIn: 'rendered' });
  assert.deepEqual(result, { error: 'too_complex' });
});

test('a refused document is reported as unavailable, never guessed', async () => {
  const page = await record(doc(reconstruction(1_500)));
  assert.equal((page.content_stats as Row).rendered_html, 'too_complex');
  assert.equal((page.signal_status as Row).headings, 'unavailable');
  assert.equal(page.content_hash, null);
  assert.equal(page.title, null);
});

test('large ordinary documents within the parse budget are still parsed', async () => {
  const result = await extract(doc(`<main>${'<p>word</p>'.repeat(60_000)}</main>`));
  assert.equal(result.content.wordCount, 60_000);
});

test('stray <html>/<body> attributes stay ignored without source locations', async () => {
  const result = await extract('<html><head><title>T</title></head><body><p>x</p><html lang="xx"><body class="spoof"></body></html></body></html>');
  assert.equal(result.head.lang, null);
});

// Finding 4: standards-aware charset prescan (WHATWG "prescan a byte stream")

const latin1 = (text: string) => Uint8Array.from([...text].map((char) => char.charCodeAt(0)));
const ascii = (text: string) => latin1(text);
const page = (head: string, title = 'Café') => `<html><head>${head}<title>${title}</title></head></html>`;

test('a meta charset inside a comment is ignored', () => {
  const html = decodeHtml(latin1(page('<!-- <meta charset="koi8-r"> --><meta charset="windows-1252">')), 'text/html');
  assert.ok(html.includes('Café'));
});

test('charset= inside unrelated attributes or other tags is ignored', () => {
  const utf8 = new TextEncoder().encode(page('<meta name="description" content="charset=koi8-r"><a title="charset=koi8-r">x</a>'));
  assert.ok(decodeHtml(utf8, 'text/html').includes('Café'), 'falls back to UTF-8');
  const quoted = new TextEncoder().encode(page('<meta property="og:title" content="<meta charset=koi8-r>">'));
  assert.ok(decodeHtml(quoted, 'text/html').includes('Café'));
});

test('an invalid declaration is skipped and a later valid one is used', () => {
  assert.ok(decodeHtml(latin1(page('<meta charset="no-such-encoding"><meta charset="windows-1252">')), null).includes('Café'));
});

test('http-equiv Content-Type works with attributes in any order; a pragma without http-equiv does not', () => {
  assert.ok(decodeHtml(latin1(page('<meta content="text/html; charset=windows-1252" http-equiv="Content-Type">')), null).includes('Café'));
  const noPragma = new TextEncoder().encode(page('<meta content="text/html; charset=koi8-r">'));
  assert.ok(decodeHtml(noPragma, null).includes('Café'));
});

test('byte order marks win over HTTP and meta; HTTP charset wins over meta', () => {
  const utf8 = new TextEncoder().encode(page('<meta charset="windows-1252">'));
  assert.ok(decodeHtml(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8]), 'text/html; charset=koi8-r').includes('Café'));
  const text = page('');
  const le = new Uint8Array(2 + text.length * 2);
  le.set([0xff, 0xfe]);
  [...text].forEach((char, i) => { le[2 + i * 2] = char.charCodeAt(0); });
  assert.ok(decodeHtml(le, 'text/html; charset=windows-1252').includes('Café'));
  const be = new Uint8Array(2 + text.length * 2);
  be.set([0xfe, 0xff]);
  [...text].forEach((char, i) => { be[3 + i * 2] = char.charCodeAt(0); });
  assert.ok(decodeHtml(be, null).includes('Café'));
  assert.ok(decodeHtml(latin1(page('<meta charset="koi8-r">')), 'text/html; charset=windows-1252').includes('Café'));
});

test('a meta UTF-16 declaration means UTF-8; x-user-defined means windows-1252; declarations after 1024 bytes are ignored', () => {
  assert.ok(decodeHtml(new TextEncoder().encode(page('<meta charset="utf-16le">')), null).includes('Café'));
  assert.ok(decodeHtml(latin1(page('<meta charset="x-user-defined">')), null).includes('Café'));
  const late = new TextEncoder().encode(page(`<!--${' '.repeat(1100)}--><meta charset="koi8-r">`));
  assert.ok(decodeHtml(late, null).includes('Café'));
  assert.equal(decodeHtml(ascii('<html></html>'), null), '<html></html>');
});
