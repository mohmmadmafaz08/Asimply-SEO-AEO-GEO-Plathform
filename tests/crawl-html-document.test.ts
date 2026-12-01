import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { extractHtml, type HtmlObservation } from '../supabase/functions/_shared/crawl/html/extract.ts';

const HOSTS = new Set(['example.com', 'www.example.com']);
const fixture = (name: string) => readFileSync(new URL(`./fixtures/html/${name}`, import.meta.url), 'utf8');

async function observe(html: string, documentUrl = 'https://example.com/a/b', hosts: ReadonlySet<string> = HOSTS): Promise<HtmlObservation> {
  const result = await extractHtml(html, { documentUrl, hosts, observedIn: 'rendered' });
  assert.ok(!('error' in result), `extraction failed: ${JSON.stringify(result)}`);
  return result;
}

test('recorded page: the inlined Instagram document does not contaminate the page', async () => {
  const page = await observe(fixture('mafazstudios-home.rendered.html'), 'https://mafazstudios.netlify.app/',
    new Set(['mafazstudios.netlify.app', 'www.mafazstudios.netlify.app']));
  assert.equal(page.head.lang, 'en');
  assert.equal(page.head.title, 'mafazstudios — App & Web Development Studio');
  assert.equal(page.head.titleCount, 1, 'the embedded <title>Instagram</title> is not a second title');
  assert.equal(page.head.metaRobots, null);
  assert.equal(page.head.social['og:title'], 'mafazstudios — App & Web Development Studio');
  assert.equal(page.embeddedDocumentsExcluded, 1);
  assert.ok(!page.links.some((link) => link.toUrl.includes('cdninstagram')));
  assert.ok(!page.images.some((image) => (image.src ?? '').includes('cdninstagram')));
});

test('HTML5 error recovery cannot promote an embedded document\'s attributes or head elements', async () => {
  const page = await observe('<html><head><title>Mine</title></head><body><p>Hello world</p>'
    + '<html lang="fr" data-x="1"><head><title>Theirs</title><meta name="robots" content="noindex">'
    + '<link rel="canonical" href="https://evil.example/"></head><body class="evil"></body></html></body></html>');
  assert.equal(page.head.lang, null, 'lang from an embedded <html> is not the page language');
  assert.equal(page.head.title, 'Mine');
  assert.equal(page.head.titleCount, 1);
  assert.equal(page.head.metaRobots, null, 'a robots meta outside the head is ignored');
  assert.deepEqual(page.head.canonicals, [], 'a canonical outside the head is ignored');
});

test('relative URLs resolve against the first base href in the head; a base in the body is ignored', async () => {
  const page = await observe('<html><head><base href="/sub/"><base href="https://other.example/"></head>'
    + '<body><base href="https://evil.example/"><a href="page">p</a><img src="i.png" alt="x"></body></html>');
  assert.equal(page.head.baseUrl, 'https://example.com/sub/');
  assert.equal(page.links[0].toUrl, 'https://example.com/sub/page');
  assert.equal(page.images[0].src, 'https://example.com/sub/i.png');
  const unsafeBase = await observe('<html><head><base href="javascript:alert(1)"></head><body><a href="x">x</a></body></html>');
  assert.equal(unsafeBase.links[0].toUrl, 'https://example.com/a/x', 'a non-http base falls back to the document URL');
});

test('malformed HTML is handled without throwing', async () => {
  const page = await observe('<<<div><a href="/ok">ok</a><p><b><i>unclosed <a href="/x"<img src=>>>');
  assert.ok(page.links.some((link) => link.toUrl === 'https://example.com/ok'));
});

test('scripts are never executed and nothing is fetched while parsing', async () => {
  const originalFetch = globalThis.fetch;
  let fetched = 0;
  globalThis.fetch = (async () => {
    fetched += 1;
    throw new Error('network access during extraction');
  }) as typeof fetch;
  try {
    await observe('<html><head><script>globalThis.__asimplyPwned = 1</script><link rel="stylesheet" href="https://evil.example/x.css">'
      + '</head><body><img src="https://evil.example/x.png" onerror="globalThis.__asimplyPwned = 2">'
      + '<iframe src="https://evil.example/"></iframe><object data="https://evil.example/o"></object></body></html>');
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(fetched, 0);
  assert.equal((globalThis as Record<string, unknown>).__asimplyPwned, undefined);
});

test('template and noscript content is not part of the page', async () => {
  const page = await observe('<html><body><template><a href="/hidden">h</a><h1>Hidden</h1></template>'
    + '<noscript><a href="/noscript">n</a></noscript><a href="/visible">v</a></body></html>');
  assert.deepEqual(page.links.map((link) => link.toUrl), ['https://example.com/visible']);
  assert.deepEqual(page.headings, []);
});

test('input size is capped: an oversized document is refused, not partially reported as complete', async () => {
  const huge = `<html><body>${'<p>word</p>'.repeat(300_000)}</body></html>`;
  const result = await extractHtml(huge, { documentUrl: 'https://example.com/', hosts: HOSTS, observedIn: 'rendered' });
  assert.deepEqual(result, { error: 'too_large' });
});

test('deep nesting and huge node counts stay bounded and say they were truncated', async () => {
  const started = Date.now();
  const page = await observe(`<html><body>${'<div>'.repeat(60_000)}<a href="/deep">deep</a>${'</div>'.repeat(60_000)}</body></html>`);
  assert.ok(Date.now() - started < 5000);
  assert.ok(page.truncation.nodes || page.links.length === 1);
  // 130,000 spans (1.8 MB, under the input cap) are 260,000 nodes, over the 200,000-node parse
  // budget: the document is refused while parsing, not partially observed.
  const wide = await extractHtml(`<html><body>${'<span>a</span>'.repeat(130_000)}<a href="/late">late</a></body></html>`,
    { documentUrl: 'https://example.com/', hosts: new Set(['example.com']), observedIn: 'rendered' });
  assert.deepEqual(wide, { error: 'too_complex' });
});
