import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractHtml, type HtmlObservation } from '../supabase/functions/_shared/crawl/html/extract.ts';
import { hammingDistance } from '../supabase/functions/_shared/crawl/html/content.ts';

const HOSTS = new Set(['example.com', 'www.example.com']);

async function page(body: string, headMarkup = '<title>Studio | Example Co</title>'): Promise<HtmlObservation> {
  const result = await extractHtml(`<!doctype html><html><head>${headMarkup}</head><body>${body}</body></html>`,
    { documentUrl: 'https://example.com/page', hosts: HOSTS, observedIn: 'rendered' });
  assert.ok(!('error' in result));
  return result;
}

test('the full heading outline is kept in order with level, landmark and question form', async () => {
  const result = await page('<header><h2>Brand</h2></header><main><h1> Welcome  home </h1><section><h3>Do you ship worldwide?</h3>'
    + '<h4><span>Nested</span> text</h4></section></main><footer><h6>Legal</h6></footer>');
  assert.deepEqual(result.headings.map((h) => [h.level, h.text, h.landmark, h.isQuestion]), [
    [2, 'Brand', 'header', false], [1, 'Welcome home', 'main', false], [3, 'Do you ship worldwide?', 'main', true],
    [4, 'Nested text', 'main', false], [6, 'Legal', 'footer', false],
  ]);
  assert.equal(result.content.h1Count, 1);
});

test('links: internal and external, rel and target, anchor text with fallbacks, landmark, fragments, repeats', async () => {
  const result = await page('<nav><a href="/team">Team</a><a href="/team#x">Team again</a></nav>'
    + '<main role="main"><a href="https://WWW.example.com/About">About</a><a href="https://partner.example/" rel="NoFollow sponsored" target="_blank">'
    + '<img src="/p.png" alt="Partner logo"></a><a href="#top" aria-label="Back to top"></a><a href="mailto:x@example.com">mail</a>'
    + '<a href="javascript:void(0)">js</a><a>no href</a></main>');
  assert.deepEqual(result.links.map((link) => [link.toUrl, link.isInternal, link.anchorText, link.landmark, link.occurrences]), [
    ['https://example.com/team', true, 'Team', 'nav', 2],
    ['https://www.example.com/About', true, 'About', 'main', 1],
    ['https://partner.example/', false, 'Partner logo', 'main', 1],
    ['https://example.com/page', true, 'Back to top', 'main', 1],
  ]);
  assert.deepEqual(result.links[2].rel, ['nofollow', 'sponsored']);
  assert.equal(result.links[2].targetBlank, true);
  assert.equal(result.links[3].isFragment, true);
  assert.equal(result.content.nonHttpLinks, 2);
  assert.equal(result.content.internalLinks, 3);
  assert.equal(result.content.externalLinks, 1);
});

test('more than 500 distinct links are capped and the total is kept', async () => {
  const result = await page(Array.from({ length: 520 }, (_, i) => `<a href="/p${i}">p${i}</a>`).join(''));
  assert.equal(result.links.length, 500);
  assert.deepEqual(result.truncation.links, { kept: 500, total: 520 });
  assert.equal(result.content.internalLinks, 520, 'counts describe the page, not the cap');
});

test('images: alt missing versus empty, data and missing sources, dimensions and loading', async () => {
  const result = await page('<main><img src="/a.png" alt="A chart" width="640" height="480" loading="LAZY">'
    + '<img src="/b.png" alt=""><img src="/c.png"><img src="data:image/png;base64,AAAA" alt="inline">'
    + '<img alt="no source"><img src="https://cdn.other.example/d.png" width="wide" loading="soon"></main>');
  assert.deepEqual(result.images.map((image) => [image.srcKind, image.src, image.alt, image.width, image.height, image.loading, image.isExternal]), [
    ['url', 'https://example.com/a.png', 'A chart', 640, 480, 'lazy', false],
    ['url', 'https://example.com/b.png', '', null, null, null, false],
    ['url', 'https://example.com/c.png', null, null, null, null, false],
    ['data', null, 'inline', null, null, null, false],
    ['missing', null, 'no source', null, null, null, false],
    ['url', 'https://cdn.other.example/d.png', null, null, null, null, true],
  ]);
});

test('structured data: JSON-LD types across @graph, parse errors, microdata and RDFa', async () => {
  const result = await page('<script type="application/ld+json">{"@context":"https://schema.org","@graph":['
    + '{"@type":"Organization","name":"Example Co","url":"https://example.com"},{"@type":["WebSite","Thing"],"name":"Example"}]}</script>'
    + '<script type="application/ld+json">{not json</script>'
    + '<div itemscope itemtype="https://schema.org/Product"><span itemprop="name">Widget</span>'
    + '<div itemprop="offers" itemscope itemtype="https://schema.org/Offer"><span itemprop="price">5</span></div></div>'
    + '<div vocab="https://schema.org/" typeof="Person"><span property="name">Ada</span></div>');
  const byFormat = (format: string) => result.structuredData.filter((item) => item.format === format);
  assert.deepEqual(byFormat('json-ld').map((item) => [item.parseOk, item.types, item.itemCount]), [
    [true, ['Organization', 'WebSite', 'Thing'], 2],
    [false, [], 0],
  ]);
  assert.ok(byFormat('json-ld')[1].error);
  assert.deepEqual(byFormat('microdata').map((item) => [item.types, item.propertyKeys]), [[['Product'], ['name', 'offers']]]);
  assert.deepEqual(byFormat('rdfa').map((item) => [item.types, item.propertyKeys]), [[['Person'], ['name']]]);
  assert.deepEqual(result.structuredDataTypes, ['Organization', 'WebSite', 'Thing', 'Product', 'Person']);
});

test('questions: headings, details, definition lists, FAQ buttons and FAQPage, with answer availability only', async () => {
  const result = await page('<section><h2>Frequently asked questions</h2>'
    + '<h3>How long does a project take?</h3><p>Most projects take six to twelve weeks from kickoff.</p>'
    + '<details><summary>Do you offer support?</summary>Yes, for twelve months after launch.</details>'
    + '<dl><dt>Where are you based?</dt><dd>Remote, worldwide.</dd></dl>'
    + '<button><span>What tech do you use?</span></button>'
    + '<button><span>Do you work with startups?</span><p>Yes, often.</p></button></section>'
    + '<h2>Why choose us?</h2><h2>Next section</h2>'
    + '<script type="application/ld+json">{"@type":"FAQPage","mainEntity":[{"@type":"Question","name":"Is it secure?",'
    + '"acceptedAnswer":{"@type":"Answer","text":"Yes, very secure indeed."}}]}</script>');
  assert.deepEqual(result.questions.map((q) => [q.sourceKind, q.question, q.answerPresent, q.answerWords, q.inFaqSection]), [
    ['heading', 'How long does a project take?', true, 9, true],
    ['summary', 'Do you offer support?', true, 6, true],
    ['dt', 'Where are you based?', true, 2, true],
    ['button', 'What tech do you use?', false, null, true],
    ['button', 'Do you work with startups?', true, 2, true],
    ['heading', 'Why choose us?', false, null, false],
    ['json_ld', 'Is it secure?', true, 4, false],
  ]);
  assert.ok(!JSON.stringify(result.questions).includes('six to twelve'), 'answer text is never kept');
});

test('entities are declared observations with their source, never verified facts', async () => {
  const result = await page('<footer><p>© 2026 Example Co. All rights reserved.</p></footer>'
    + '<script type="application/ld+json">{"@type":"Organization","name":"Example Co","logo":"/logo.png",'
    + '"sameAs":["https://social.example/exampleco"],"email":"hello@example.com","telephone":"+1 555 0100",'
    + '"address":{"@type":"PostalAddress","addressLocality":"Pune"}}</script>'
    + '<script type="application/ld+json">{"@type":"Article","author":{"@type":"Person","name":"Ada Writer"},'
    + '"datePublished":"2026-01-02","dateModified":"2026-02-03","brand":{"name":"Widgets"}}</script>',
  '<title>Pricing | Example Co</title><meta property="og:site_name" content="Example">');
  assert.deepEqual(result.entities.map((e) => [e.kind, e.value, e.source]), [
    ['site_name', 'Example', 'og'],
    ['organization_name', 'Example Co', 'json-ld'],
    ['logo', 'https://example.com/logo.png', 'json-ld'],
    ['same_as', 'https://social.example/exampleco', 'json-ld'],
    ['contact_email_domain', 'example.com', 'json-ld'],
    ['telephone_present', 'true', 'json-ld'],
    ['address_present', 'true', 'json-ld'],
    ['author', 'Ada Writer', 'json-ld'],
    ['date_published', '2026-01-02', 'json-ld'],
    ['date_modified', '2026-02-03', 'json-ld'],
    ['brand_name', 'Widgets', 'json-ld'],
    ['organization_name', 'Example Co', 'footer_copyright'],
  ]);
  assert.ok(!result.entities.some((e) => (e.source as string) === 'title_suffix'), 'a title separator is too ambiguous to declare a name');
  assert.ok(!JSON.stringify(result.entities).includes('hello@'), 'e-mail addresses are reduced to their domain');
  assert.ok(!JSON.stringify(result.entities).includes('555'), 'telephone numbers are recorded as present only');
});

test('content statistics describe structure; hashes and SimHash fingerprint the main text', async () => {
  // A long article, the same article with one word changed, and an unrelated one.
  const article = Array.from({ length: 150 }, (_, i) => `term${i}`);
  const text = article.join(' ');
  const edited = article.map((word, i) => (i === 75 ? 'changed' : word)).join(' ');
  const a = await page(`<nav><a href="/">Home</a></nav><main><p>${text}</p><ul><li>one</li><li>two</li></ul><table><tr><td>x</td></tr></table><form></form></main>`);
  const same = await page(`<nav><a href="/x">Other nav</a></nav><main><p>${text}</p><ul><li>one</li><li>two</li></ul><table><tr><td>x</td></tr></table></main>`);
  const near = await page(`<main><p>${edited}</p><ul><li>one</li><li>two</li></ul><table><tr><td>x</td></tr></table></main>`);
  const different = await page(`<main><p>${Array.from({ length: 150 }, (_, i) => `other${i}`).join(' ')}</p></main>`);
  assert.equal(a.content.paragraphs, 1);
  assert.equal(a.content.lists, 1);
  assert.equal(a.content.listItems, 2);
  assert.equal(a.content.tables, 1);
  assert.equal(a.content.forms, 1);
  assert.deepEqual(a.content.landmarks, { header: 0, nav: 1, main: 1, aside: 0, footer: 0 });
  assert.equal(a.content.contentHash, same.content.contentHash, 'navigation does not change the main-content hash');
  assert.notEqual(a.content.contentHash, near.content.contentHash);
  assert.ok(hammingDistance(a.content.simhash, near.content.simhash) <= 10, 'near duplicates are close');
  assert.ok(hammingDistance(a.content.simhash, different.content.simhash) > 15, 'different pages are far apart');
  assert.match(a.content.contentHash ?? '', /^[0-9a-f]{64}$/);
  assert.ok(a.content.wordCount > 100);
});
