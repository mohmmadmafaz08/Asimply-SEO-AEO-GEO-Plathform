import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildPageRecord, type SourceObservation } from '../supabase/functions/_shared/crawl/page-builder.ts';
import { createCrawlScope } from '../supabase/functions/_shared/crawl/scope.ts';
import type { ProviderPage } from '../supabase/functions/_shared/crawl/provider.ts';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/html/${name}`, import.meta.url), 'utf8');
const SITE = 'https://mafazstudios.netlify.app/';
const site = createCrawlScope(SITE);
const example = createCrawlScope('https://example.com/');

const provider = (rawHtml: string | null, overrides: Partial<ProviderPage> = {}): ProviderPage => ({
  httpStatus: 200, finalUrl: null, contentType: 'text/html; charset=utf-8', creditsUsed: 1,
  markdown: 'studio '.repeat(30), rawHtml, ...overrides,
});
const collected = (html: string | null, overrides: Partial<Extract<SourceObservation, { status: 'collected' }>> = {}): SourceObservation => ({
  status: 'collected', httpStatus: 200, finalUrl: 'https://example.com/page', redirectChain: [], xRobotsTag: null,
  linkHeader: null, contentType: 'text/html', html, ...overrides,
});
type Row = Record<string, unknown>;
const page = (html: string) => `<!doctype html><html lang="en"><head><title>T</title></head><body><main>${html}</main></body></html>`;

test('recorded homepage: the record matches what the M4.0 spike observed', async () => {
  const record = await buildPageRecord({
    url: SITE, finalUrl: SITE, scope: site,
    provider: provider(fixture('mafazstudios-home.rendered.html')),
    source: collected(fixture('mafazstudios-home.source.html'), { finalUrl: SITE }),
  });
  const p = record.page;
  assert.equal(p.title, 'mafazstudios — App & Web Development Studio');
  assert.equal(p.meta_description, 'mafazstudios designs and builds apps, websites and digital products with clean, considered craft.');
  assert.equal(p.lang, 'en');
  assert.equal(p.canonical_kind, 'missing');
  assert.equal(p.canonical_url, null);
  assert.equal(p.meta_robots, null);
  assert.equal(p.indexability, 'indexable');
  assert.deepEqual(p.indexability_reasons, []);
  assert.deepEqual((p.headings as Row[]).map((h) => `h${h.level}`), ['h1', 'h2', 'h3', 'h3', 'h3', 'h2', 'h2', 'h2']);
  assert.equal(p.h1_count, 1);
  const social = p.social as Row;
  assert.equal(social['twitter:card'], 'summary_large_image');
  assert.equal(social['og:image'], undefined, 'no og:image is declared');
  const questions = p.questions as Row[];
  assert.equal(questions.length, 5);
  assert.deepEqual(questions.map((q) => q.answer_present), [true, false, false, false, false]);
  assert.equal(questions[0].answer_words, 16);
  assert.ok(questions.every((q) => q.in_faq_section === true && q.source_kind === 'button'));
  const images = p.images as Row[];
  assert.deepEqual(images.map((i) => [i.alt, i.loading, i.width, i.height, i.is_external]), [['', 'lazy', 1920, 1088, false]]);
  const links = p.links as Row[];
  const instagram = links.find((l) => String(l.to_url).startsWith('https://www.instagram.com/'));
  assert.deepEqual([instagram?.is_internal, instagram?.rel, instagram?.target_blank], [false, ['noreferrer'], true]);
  assert.equal(links.find((l) => l.to_url === SITE)?.is_fragment, false, 'the logo link is the page itself, not a fragment');
  assert.ok(links.every((l) => /^[0-9a-f]{64}$/.test(String(l.to_url_hash))));
  assert.deepEqual(p.head_source_differs, []);
  assert.equal((p.content_stats as Row).embedded_documents_excluded, 1);
  assert.equal((p.content_stats as Row).extractor_version, 'html-v3');
  assert.deepEqual((p.findings as Row[]).map((f) => f.rule_id), ['canonical.missing'],
    'the recorded homepage has no canonical; every other rule passes (not listed in a sitemap here)');
  assert.deepEqual(p.structured_data_types, []);
  assert.deepEqual((p.entities as Row[]).map((e) => [e.kind, e.value, e.source]), [['organization_name', 'mafazstudios', 'footer_copyright']]);
  assert.ok(record.links.includes('https://mafazstudios.netlify.app/services'));
  assert.ok(record.links.includes('https://mafazstudios.netlify.app/contact'));
  assert.ok(!record.links.some((link) => link.includes('instagram.com')), 'only internal links feed the frontier');
});

test('indexability reasons keep their provenance: rendered meta, source meta, header, status, canonical', async () => {
  const run = async (rendered: string, source: SourceObservation, status = 200) =>
    (await buildPageRecord({ url: 'https://example.com/page', finalUrl: 'https://example.com/page', scope: example,
      provider: provider(rendered, { httpStatus: status }), source })).page;
  const plain = page('<p>hello</p>');
  assert.deepEqual((await run(plain, collected(plain, { xRobotsTag: 'noindex' }))).indexability_reasons, ['noindex_header']);
  assert.deepEqual((await run(plain, collected(plain, { xRobotsTag: 'googlebot: noindex, nofollow' }))).indexability_reasons, ['noindex_header']);
  assert.deepEqual((await run(plain, collected(plain, { xRobotsTag: 'otherbot: noindex' }))).indexability, 'indexable');
  const noindex = '<!doctype html><html><head><meta name="robots" content="NOINDEX"></head><body><p>x</p></body></html>';
  assert.deepEqual((await run(noindex, collected(plain))).indexability_reasons, ['noindex_meta_rendered']);
  assert.deepEqual((await run(plain, collected(noindex))).indexability_reasons, ['noindex_meta_source']);
  assert.deepEqual((await run(plain, collected(plain), 404)).indexability_reasons, ['http_status_404']);
  const other = '<!doctype html><html><head><link rel="canonical" href="/elsewhere"></head><body><p>x</p></body></html>';
  const canonicalised = await run(other, collected(plain));
  assert.equal(canonicalised.canonical_kind, 'other');
  assert.equal(canonicalised.canonical_url, 'https://example.com/elsewhere');
  assert.deepEqual(canonicalised.indexability_reasons, ['canonical_points_elsewhere']);
  assert.equal(canonicalised.indexability, 'non_indexable');
  const viaHeader = await run(plain, collected(plain, { linkHeader: '<https://example.com/other>; rel="canonical", <https://example.com/x.css>; rel=preload' }));
  assert.equal(viaHeader.canonical_kind, 'other');
  assert.deepEqual((viaHeader.head_source as Row).link_header_canonicals, ['https://example.com/other']);
});

test('without the server response, indexability is unknown rather than assumed', async () => {
  const record = await buildPageRecord({ url: 'https://example.com/page', finalUrl: 'https://example.com/page', scope: example,
    provider: provider(page('<p>x</p>')), source: { status: 'not_checked', reason: 'crawl_delay' } });
  assert.equal(record.page.indexability, 'unknown');
  const signals = record.page.signal_status as Row;
  assert.deepEqual([signals.source_head, signals.response_headers, signals.redirects], ['not_checked', 'not_checked', 'not_checked']);
  assert.deepEqual((record.page.head_source as Row), { status: 'not_checked', reason: 'crawl_delay' });
  const failed = await buildPageRecord({ url: 'https://example.com/page', finalUrl: 'https://example.com/page', scope: example,
    provider: provider(page('<p>x</p>')), source: { status: 'unavailable', reason: 'WEBSITE_TIMEOUT' } });
  assert.equal((failed.page.signal_status as Row).source_head, 'unavailable');
  assert.deepEqual(failed.page.head_source, { status: 'unavailable', reason: 'WEBSITE_TIMEOUT' });
});

test('server versus rendered differences are listed by field; the redirect chain comes from the server', async () => {
  const rendered = '<!doctype html><html lang="en"><head><title>Rendered</title><meta name="description" content="Same">'
    + '<link rel="canonical" href="https://example.com/page"></head><body><p>x</p></body></html>';
  const source = '<!doctype html><html lang="de"><head><title>Server</title><meta name="description" content="Same"></head><body></body></html>';
  const record = await buildPageRecord({ url: 'https://example.com/old', finalUrl: 'https://example.com/page', scope: example,
    provider: provider(rendered), source: collected(source, { redirectChain: [{ url: 'https://example.com/old', status: 301 }] }) });
  assert.deepEqual(record.page.head_source_differs, ['title', 'canonical', 'lang']);
  assert.deepEqual(record.page.redirect_chain, [{ url: 'https://example.com/old', status: 301 }]);
  const head = record.page.head_source as Row;
  assert.equal(head.title, 'Server');
  assert.equal(head.http_status, 200);
});

test('capped families are marked truncated and keep their totals; nothing is presented as complete', async () => {
  const many = page(Array.from({ length: 520 }, (_, i) => `<a href="/p${i}">p</a>`).join(''));
  const record = await buildPageRecord({ url: 'https://example.com/page', finalUrl: 'https://example.com/page', scope: example,
    provider: provider(many), source: collected(many) });
  assert.equal((record.page.links as Row[]).length, 500);
  assert.equal((record.page.signal_status as Row).links, 'truncated');
  assert.deepEqual(((record.page.content_stats as Row).truncation as Row).links, { kept: 500, total: 520 });
  assert.equal(record.page.internal_link_count, 520);
  assert.equal(record.links.length, 500, 'only stored links are followed');
});

test('without rendered HTML the page keeps its fetch facts and every HTML signal is unavailable', async () => {
  const record = await buildPageRecord({ url: 'https://example.com/page', finalUrl: 'https://example.com/page', scope: example,
    provider: provider(null), source: { status: 'not_checked', reason: 'crawl_delay' } });
  const signals = record.page.signal_status as Row;
  assert.deepEqual([signals.rendered_head, signals.headings, signals.links, signals.structured_data], ['unavailable', 'unavailable', 'unavailable', 'unavailable']);
  assert.equal(record.page.http_status, 200);
  assert.equal(record.page.title, null);
  assert.deepEqual(record.links, []);
});

test('hostile values stay within the database bounds and their caps are reported', async () => {
  const rel = Array.from({ length: 10 }, (_, i) => `${'r'.repeat(30)}${i}`).join(' ');
  const blocks = Array.from({ length: 60 }, (_, i) =>
    `<script type="application/ld+json">{"@type":${JSON.stringify(Array.from({ length: 20 }, (_, t) => `T${i}x${t}`))}}</script>`).join('');
  const hreflang = Array.from({ length: 210 }, (_, i) => `<link rel="alternate" hreflang="en-a${i}" href="/l${i}">`).join('');
  const html = `<!doctype html><html lang="${'x'.repeat(60)}"><head><title>T</title>${hreflang}</head>`
    + `<body><main><a rel="${rel}" href="/x">x</a>${blocks}</main></body></html>`;
  const record = await buildPageRecord({ url: 'https://example.com/page', finalUrl: 'https://example.com/page', scope: example,
    provider: provider(html), source: collected(html) });
  const p = record.page;
  assert.ok(String(p.lang).length <= 35, 'lang fits its column');
  assert.ok((p.structured_data_types as string[]).length <= 50, 'structured_data_types fits its column');
  for (const link of p.links as Row[]) assert.match((link.rel as string[]).join(' '), /^[a-z0-9 -]{0,200}$/);
  assert.ok((p.structured_data as Row[]).length <= 50);
  const signals = p.signal_status as Row;
  assert.equal(signals.structured_data, 'truncated', 'structured data dropped from either observation is reported');
  assert.equal(signals.rendered_head, 'truncated', 'capped head values (lang, hreflang) are reported');
  const stats = p.content_stats as Row;
  assert.ok((stats.truncated_fields as string[]).includes('lang'));
  assert.ok((stats.truncated_fields as string[]).includes('hreflang'));
  assert.ok((stats.truncated_fields as string[]).includes('structured_data_types'));
});

test('structured data from the server source counts toward truncation, not only the rendered DOM', async () => {
  const ld = (n: number) => Array.from({ length: n }, () => '<script type="application/ld+json">{"@type":"Thing"}</script>').join('');
  const record = await buildPageRecord({ url: 'https://example.com/page', finalUrl: 'https://example.com/page', scope: example,
    provider: provider(page(ld(30))), source: collected(page(ld(30))) });
  assert.equal((record.page.structured_data as Row[]).length, 50);
  assert.equal((record.page.signal_status as Row).structured_data, 'truncated');
  assert.deepEqual(((record.page.content_stats as Row).truncation as Row).structured_data, { kept: 50, total: 60 });
});

test('a document over the parse budget is refused: HTML signals unavailable, no fingerprints', async () => {
  // 1.7 M characters (under the 2 M input cap) but about 420,000 nodes (over the 200,000-node parse budget).
  const huge = page('<i>w</i>'.repeat(210_000));
  const record = await buildPageRecord({ url: 'https://example.com/page', finalUrl: 'https://example.com/page', scope: example,
    provider: provider(huge), source: { status: 'not_checked', reason: 'crawl_delay' } });
  assert.equal((record.page.content_stats as Row).rendered_html, 'too_complex');
  assert.equal((record.page.signal_status as Row).headings, 'unavailable');
  assert.equal((record.page.signal_status as Row).links, 'unavailable');
  assert.equal(record.page.content_hash, null);
  assert.equal(record.page.simhash, null);
});

test('without any HTML to read robots directives from, indexability is unknown even with headers', async () => {
  const record = await buildPageRecord({ url: 'https://example.com/page', finalUrl: 'https://example.com/page', scope: example,
    provider: provider(null), source: collected(null, { contentType: 'application/octet-stream' }) });
  assert.equal(record.page.indexability, 'unknown');
  assert.deepEqual(record.page.indexability_reasons, []);
});

test('structured data present only in the server HTML or only after rendering is recorded per observation', async () => {
  const ld = '<script type="application/ld+json">{"@type":"Organization","name":"Example"}</script>';
  const record = await buildPageRecord({ url: 'https://example.com/page', finalUrl: 'https://example.com/page', scope: example,
    provider: provider(page(`<p>x</p>${ld}`)), source: collected(page('<p>x</p>')) });
  const items = record.page.structured_data as Row[];
  assert.deepEqual(items.map((item) => [item.observed_in, item.types]), [['rendered', ['Organization']]]);
  assert.deepEqual(record.page.head_source_differs, ['structured_data']);
});
